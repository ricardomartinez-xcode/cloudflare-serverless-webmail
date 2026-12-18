import { securityIdentifier, validateUserEmail } from "./auth";
import { reserveSmtp2go, sendSmtp2go, smtp2goEnabled } from "./smtp2go";
import { passwordIterations, readJsonObject, requestIpHash, verifyTurnstile } from "./auth";
import { mailDomains } from "./domains";
import { generateRecoveryCodes, hashPassword, hashRecoveryCode, sha256, validateNewPassword } from "./security";
import { consume, RESERVED } from "./tenant-signup";
import { checkSameOrigin, HttpError, json } from "./utils";

export function nativeDomains(env: Env): string[] {
  const domains = (env as Env & {NATIVE_SIGNUP_DOMAINS?:string}).NATIVE_SIGNUP_DOMAINS;
  if (!domains || env.EMAIL_ROUTING_MODE !== "catch_all" ||
      !env.TURNSTILE_SITE_KEY || !env.TURNSTILE_SECRET_KEY?.trim()) return [];
  try { if (!smtp2goEnabled(verificationTransport(env), verificationSender)) return []; }
  catch { return []; }
  const allowed = mailDomains(env);
  return [...new Set(domains.split(",").map(x=>x.trim()).filter(x=>x==="relnets.com" && allowed.includes(x)))];
}

const reserved = [...RESERVED, "staff","team","equipo","payments","pagos","facturacion","seguridad",
  "ayuda","oficial","official","compliance","password","cuentas","accounts","privacidad",
  "privacy","notifications","notificaciones","verificacion","recovery","sistemas","direccion","moderator",
  "ceo","dmarc","dkim","smtp","imap","autodiscover","autoconfig","aeris","hermes","astraea"];

function personalName(value: unknown) {
  if (typeof value !== "string" || !/^[a-zA-Z][a-zA-Z0-9._-]{2,30}[a-zA-Z0-9]$/.test(value) ||
      /[._-]{2}/.test(value)) throw new HttpError(400,"Elige un nombre de 4 a 32 caracteres.","invalid_name");
  const part = value.toLowerCase();
  const folded = part.replace(/[._-]/g,"").replace(/0/g,"o").replace(/1/g,"i").replace(/3/g,"e").replace(/4/g,"a").replace(/5/g,"s");
  if (reserved.some(word=>folded.startsWith(word.replace(/-/g,""))) || /relnets|relead/.test(folded)) {
    throw new HttpError(409,"Elige otra dirección.","address_unavailable");
  }
  return part;
}

const verificationSender = "no-reply@relnets.com";

// Dedicated opt-in for transactional verification only. No user-selected sender or content.
function verificationTransport(env: Env): Env {
  const enabled=(env as Env & { SIGNUP_EMAIL_ENABLED?:string }).SIGNUP_EMAIL_ENABLED;
  if (enabled!=="true") return env;
  return {...env, SMTP2GO_ENABLED:"true", SMTP2GO_SENDER_DOMAINS:"relnets.com"};
}

async function verifyContact(env: Env, address: string, ip: string, body: Record<string, unknown>) {
  const contact = validateUserEmail(body.recoveryEmail);
  if (mailDomains(env).includes(contact.split("@").at(-1)!)) {
    throw new HttpError(400,"Usa un correo de recuperación externo.","external_address_required");
  }
  const key = await securityIdentifier(env,"account","signup-contact:"+contact);
  const ticket = async (code: string) => "native:verify:" +
    await securityIdentifier(env,"account",JSON.stringify([address,key,code]));
  const db = env.WEBMAIL_DB;
  if (body.verificationCode === undefined) {
    await consume(env,"native:mail:"+key,3,3600);
    await consume(env,"native:mail-ip:"+ip,5,3600);
    await consume(env,"native:mail-day",25,86400);
    const code = Array.from(crypto.getRandomValues(new Uint8Array(5)),
      n => n.toString(16).padStart(2,"0")).join("").toUpperCase();
    try {
      await reserveSmtp2go(env,crypto.randomUUID(),1).run();
      await sendSmtp2go(verificationTransport(env),{
        from:verificationSender, to:[contact], cc:[], bcc:[], attachments:[],
        subject:"Verifica tu correo para crear tu cuenta RelNets",
        text:`Tu código para registrar ${address} es ${code}. Caduca en 10 minutos. No lo compartas. Si no solicitaste esta cuenta, ignora el mensaje.`
      });
      await consume(env,await ticket(code),1,600);
    } catch {
      throw new HttpError(503,"No se pudo enviar el código. Inténtalo más tarde.","verification_unavailable");
    }
    return null;
  }
  const code = String(body.verificationCode).trim().toUpperCase();
  await consume(env,"native:verify-attempt:"+key,6,600);
  if (!/^[A-F0-9]{10}$/.test(code) || !(await db.prepare(
    "DELETE FROM signup_rate_buckets WHERE bucket=? AND expires_at>? RETURNING bucket"
  ).bind(await ticket(code),new Date().toISOString()).first())) {
    throw new HttpError(400,"Código incorrecto o vencido.","invalid_verification");
  }
  return key;
}

export async function nativeSignup(request:Request,env:Env):Promise<Response> {
  if (request.method!=="POST") return json({error:"Método no permitido."},405);
  if (!checkSameOrigin(request) || new URL(request.url).origin!=="https://mail.relnets.com") {
    throw new HttpError(403,"Origen no permitido.","origin_rejected");
  }
  const body=await readJsonObject<Record<string,unknown>>(request);
  const domain=body.domain;
  if (typeof domain!=="string" || !nativeDomains(env).includes(domain)) {
    throw new HttpError(403,"Registro no disponible.","signup_disabled");
  }
  if (Object.keys(body).some(k=>!["localPart","domain","password","turnstileToken","recoveryEmail","verificationCode"].includes(k))) {
    throw new HttpError(400,"Datos no válidos.","invalid_request");
  }
  const local=personalName(body.localPart);
  const address=local+"@"+domain;
  const password=body.password;
  try {if (body.verificationCode !== undefined) validateNewPassword(password);}
  catch (error) {throw new HttpError(400,error instanceof Error ? error.message : "Contraseña no válida.","invalid_password");}
  const challenge=body.turnstileToken;
  const ip=await requestIpHash(request,env);
  if (typeof challenge!=="string" || challenge.length<10 || challenge.length>2048) {
    throw new HttpError(403,"Completa la verificación.","challenge_required");
  }
  await consume(env,"native:attempt:"+ip,8,900);
  await consume(env,"native:hour",150,3600);
  if (!await verifyTurnstile(request,env,challenge,"signup")) {
    throw new HttpError(403,"Repite la verificación.","challenge_failed");
  }
  // Siteverify replay detection is eventually consistent. Reserve the digest locally too.
  await consume(env,"native:challenge:"+await sha256(challenge),1,600);
  const contactKey=await verifyContact(env,address,ip,body);
  if (!contactKey) return json({verificationRequired:true},202);
  validateNewPassword(password);
  const db=env.WEBMAIL_DB;
  const id=crypto.randomUUID(), mailbox=crypto.randomUUID(), now=new Date().toISOString();
  const record=await hashPassword(password,passwordIterations(env));
  const codes=generateRecoveryCodes(5);
  const recovery=await Promise.all(codes.map(async code=>db.prepare(
    "INSERT INTO recovery_codes(id,user_id,code_hash,created_at) VALUES(?,?,?,?)"
  ).bind(crypto.randomUUID(),id,await hashRecoveryCode(code),now)));

  // A failed reservation violates the NOT NULL guard, rolling back every row in the batch.
  function quota(bucket:string,limit:number) {
    return db.prepare(`INSERT INTO signup_rate_buckets(bucket,attempts,expires_at) VALUES(?,1,?)
      ON CONFLICT(bucket) DO UPDATE SET
        attempts=CASE WHEN expires_at<=? THEN 1 WHEN attempts<? THEN attempts+1 ELSE NULL END,
        expires_at=CASE WHEN expires_at<=? THEN excluded.expires_at ELSE expires_at END`)
      .bind(bucket,new Date(Date.now()+86400000).toISOString(),now,limit,now);
  }
  try {
    await db.batch([
      quota("native:day:"+ip,2),quota("native:day",15),
      db.prepare(`INSERT INTO users(id,login,email,display_name,password_hash,password_salt,password_iterations,
          global_role,status,must_change_password,created_at,updated_at)
        VALUES(?,CASE WHEN (SELECT COUNT(*) FROM tenant_signups WHERE verified_contact_hash LIKE 'native:%')>=100
          THEN NULL ELSE ? END,CASE WHEN EXISTS(SELECT 1 FROM mailbox_aliases WHERE address=? COLLATE NOCASE)
          OR EXISTS(SELECT 1 FROM messages WHERE mailbox=?)
          OR EXISTS(SELECT 1 FROM users WHERE login=? COLLATE NOCASE)
          OR EXISTS(SELECT 1 FROM mailboxes m WHERE m.local_part=? COLLATE NOCASE
              AND NOT EXISTS(SELECT 1 FROM tenant_signups t WHERE t.mailbox_id=m.id))
          THEN NULL ELSE ? END,?,?,?,?,'user','active',0,?,?)`)
        .bind(id,address,address,address,local,local,address,local,record.hash,record.salt,record.iterations,now,now),
      db.prepare(`INSERT INTO mailboxes(id,local_part,address,status,plus_addressing,created_by_user_id,created_at,updated_at)
        VALUES(?,?,?,'active',1,?,?,?)`).bind(mailbox,local,address,id,now,now),
      db.prepare(`INSERT INTO mailbox_members(mailbox_id,user_id,role,created_at,updated_at)
        VALUES(?,?,'owner',?,?)`).bind(mailbox,id,now,now),
      db.prepare(`INSERT INTO mailbox_provisioning(id,mailbox_id,provider,mode,status,attempt_count,created_at,updated_at)
        VALUES(?,?,'cloudflare_email_routing','catch_all','active',0,?,?)`).bind(crypto.randomUUID(),mailbox,now,now),
      // Keep the native quota namespace. Never store the verification code or recovery address in plaintext.
      db.prepare(`INSERT INTO tenant_signups(user_id,mailbox_id,tenant_domain,verified_contact_hash,created_at)
        VALUES(?,?,?,?,?)`).bind(id,mailbox,domain,"native:"+contactKey,now),
      ...recovery,
      db.prepare(`INSERT INTO audit_logs(id,actor_user_id,action,resource_type,resource_id,metadata_json,ip_hash,created_at)
        VALUES(?,?,'auth.individual_signup','user',?,'{}',?,?)`).bind(crypto.randomUUID(),id,id,ip,now)
    ]);
  } catch (err) {
    const reason=String(err);
    if (reason.includes("users.login") && !reason.includes("UNIQUE")) throw new HttpError(429,"Se alcanzó la capacidad de registro.","signup_capacity");
    if (reason.includes("signup_rate_buckets.attempts")) throw new HttpError(429,"Límite de altas alcanzado. Inténtalo mañana.","signup_rate_limit");
    if (/UNIQUE constraint|users\.email/.test(reason)) throw new HttpError(409,"Elige otra dirección.","address_unavailable");
    throw new HttpError(503,"No se pudo completar el registro.","signup_error");
  }
  return json({address,codes},201);
}
