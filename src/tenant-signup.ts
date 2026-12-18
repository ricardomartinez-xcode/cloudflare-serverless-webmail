import { requestIpHash, securityIdentifier, validateUserEmail } from "./auth";
import { routingMode, validateLocalPart } from "./authorization";
import { HttpError, checkSameOrigin } from "./utils";

export const RESERVED = new Set(["admin","administrator","root","postmaster","abuse","security","support","help","hostmaster","webmaster","mailer-daemon","mail","noreply","no-reply","billing","finance","legal","info","contact","contacto","soporte","ventas","sales","sso","auth","relnets","relead"]);
export function signupDomains(env: Env): string[] {
  if (env.OIDC_ISSUER?.replace(/\/$/,"") === "https://sso.relnets.com/realms/RelNets") return [];
  if (String(env.MAIL_SIGNUP_ENABLED) !== "true" || String(env.EMAIL_ROUTING_MODE) !== "catch_all") return [];
  const allowed = String(env.MAIL_DOMAINS || env.MAIL_DOMAIN).toLowerCase().split(",").map(x=>x.trim());
  return [...new Set(String(env.MAIL_SIGNUP_DOMAINS || "").toLowerCase().split(",").map(x=>x.trim()).filter(x=>allowed.includes(x) && x==="relnets.com"))];
}
export function signupAddress(env: Env, local: unknown, domain: unknown): string {
  const part = validateLocalPart(local);
  if (part.length < 3 || RESERVED.has(part) || /^(admin|security|postmaster|abuse)[._-]/.test(part)) throw new HttpError(400,"Nombre no disponible","signup_name_unavailable");
  if (typeof domain !== "string" || !signupDomains(env).includes(domain)) throw new HttpError(403,"Registro no disponible","signup_disabled");
  return part+"@"+domain;
}
export async function consume(env: Env, bucket: string, limit: number, ttl: number, amount=1): Promise<void> {
  if (!Number.isSafeInteger(amount) || amount<1 || amount>limit) throw new HttpError(429,"Límite temporal alcanzado","signup_rate_limit");
  const now = new Date().toISOString();
  const expires = new Date(Date.now()+ttl*1000).toISOString();
  const row = await env.WEBMAIL_DB.prepare(
    "INSERT INTO signup_rate_buckets(bucket,attempts,expires_at) VALUES(?,?,?) ON CONFLICT(bucket) DO UPDATE SET attempts=CASE WHEN expires_at<=? THEN excluded.attempts ELSE attempts+excluded.attempts END, expires_at=CASE WHEN expires_at<=? THEN excluded.expires_at ELSE expires_at END WHERE expires_at<=? OR attempts+excluded.attempts<=? RETURNING attempts"
  ).bind(bucket,amount,expires,now,now,now,limit).first<{attempts:number}>();
  if (!row) throw new HttpError(429,"Límite temporal alcanzado","signup_rate_limit");
}
export async function readSignup(request: Request, env: Env): Promise<string> {
  if (!checkSameOrigin(request) || new URL(request.url).origin !== "https://mail.relnets.com") throw new HttpError(403,"Origen no permitido","origin_rejected");
  if (!/^application\/x-www-form-urlencoded(?:;|$)/i.test(request.headers.get("content-type") || "")) throw new HttpError(415,"Formato no permitido");
  if (Number(request.headers.get("content-length")||0)>2048) throw new HttpError(413,"Solicitud demasiado grande");
  const reader=request.body?.getReader();
  if (!reader) throw new HttpError(400,"Solicitud vacía");
  let size=0, body="";
  const decoder=new TextDecoder();
  while (true) {
    const {done,value}=await reader.read();
    if (done) break;
    size+=value.byteLength;
    if (size>2048) { await reader.cancel(); throw new HttpError(413,"Solicitud demasiado grande"); }
    body+=decoder.decode(value,{stream:true});
  }
  body+=decoder.decode();
  const form=new URLSearchParams(body);
  const address=signupAddress(env,form.get("localPart"),form.get("domain"));
  await consume(env,"start:ip:"+await requestIpHash(request,env),5,900);
  await consume(env,"start:global",100,3600);
  return address;
}
export async function provisionSignup(env: Env, issuer: string, subject: string, verifiedEmail: string, address: string): Promise<string> {
  const at=address.lastIndexOf("@");
  if (signupAddress(env,address.slice(0,at),address.slice(at+1))!==address || routingMode(env)!=="catch_all") throw new HttpError(403,"Registro no disponible","signup_disabled");
  const contact=validateUserEmail(verifiedEmail);
  const managed=String(env.MAIL_DOMAINS||env.MAIL_DOMAIN).toLowerCase().split(",").map(x=>x.trim());
  if (managed.includes(contact.split("@").pop()||"")) throw new HttpError(403,"Usa un correo externo verificado","signup_external_email_required");
  if (!subject || subject.length>255) throw new HttpError(403,"Identidad inválida");
  const id=crypto.randomUUID(), mailbox=crypto.randomUUID(), now=new Date().toISOString();
  const hash=await securityIdentifier(env,"account","signup-contact:"+contact);
  await consume(env,"create:global",20,86400);
  try {
    await env.WEBMAIL_DB.batch([
      env.WEBMAIL_DB.prepare("INSERT INTO users(id,login,email,display_name,global_role,status,must_change_password,created_at,updated_at) SELECT ?,?,?,?,'user','active',0,?,? WHERE NOT EXISTS(SELECT 1 FROM users WHERE login IN (?,?) COLLATE NOCASE OR email IN (?,?) COLLATE NOCASE) AND NOT EXISTS(SELECT 1 FROM mailbox_aliases WHERE address=? COLLATE NOCASE)").bind(id,address,address,address.slice(0,at),now,now,address,contact,address,contact,address),
      env.WEBMAIL_DB.prepare("INSERT INTO mailboxes(id,local_part,address,status,plus_addressing,created_by_user_id,created_at,updated_at) VALUES(?,?,?,'active',1,?,?,?)").bind(mailbox,address.slice(0,at),address,id,now,now),
      env.WEBMAIL_DB.prepare("INSERT INTO mailbox_members(mailbox_id,user_id,role,created_at,updated_at) VALUES(?,?,'owner',?,?)").bind(mailbox,id,now,now),
      env.WEBMAIL_DB.prepare("INSERT INTO mailbox_provisioning(id,mailbox_id,provider,mode,status,attempt_count,created_at,updated_at) VALUES(?,?,'cloudflare_email_routing','catch_all','active',0,?,?)").bind(crypto.randomUUID(),mailbox,now,now),
      env.WEBMAIL_DB.prepare("INSERT INTO oidc_identities(issuer,subject,user_id,created_at) VALUES(?,?,?,?)").bind(issuer,subject,id,now),
      env.WEBMAIL_DB.prepare("INSERT INTO tenant_signups(user_id,mailbox_id,tenant_domain,verified_contact_hash,created_at) VALUES(?,?,?,?,?)").bind(id,mailbox,address.slice(at+1),hash,now)
    ]);
  } catch { throw new HttpError(409,"No se pudo registrar esa cuenta","signup_conflict"); }
  return id;
}
export async function limitSignupSend(env: Env,userId:string,recipientCount:number):Promise<void> {
  const signup=await env.WEBMAIL_DB.prepare("SELECT user_id FROM tenant_signups WHERE user_id=?").bind(userId).first();
  if (!signup) return;
  if (recipientCount>5) throw new HttpError(429,"Máximo 5 destinatarios por mensaje para cuentas de autorregistro","signup_recipient_limit");
  await consume(env,"send:user:"+userId,20,86400,recipientCount);
}
