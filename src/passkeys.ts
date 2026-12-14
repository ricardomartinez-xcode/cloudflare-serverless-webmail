import {
  generateAuthenticationOptions, generateRegistrationOptions,
  verifyAuthenticationResponse, verifyRegistrationResponse,
  type AuthenticationResponseJSON, type RegistrationResponseJSON
} from "@simplewebauthn/server";
import { base64UrlToBytes, bytesToBase64Url, randomToken, sha256 } from "./security";
import { HttpError, json } from "./utils";

type Purpose = "login" | "enroll" | "remove";
type Key = {credential_id:string; public_key:string; counter:number; rescue_hash:string};
type Ticket = {user_id:string; purpose:Purpose; credential_id:string; challenge:string;
  rescue_hash:string|null; password_stamp:string};
type Proof = {ticket?:unknown; credential?:unknown; recovery?:unknown};

function denied(): never {
  throw new HttpError(403,"Verificación no válida o vencida. Vuelve a empezar.","factor_invalid");
}

function relyingParty(request: Request, env: Env) {
  const {origin, hostname} = new URL(request.url);
  const development = String(env.ENVIRONMENT) === "development" && String(env.MAIL_DOMAIN)==="mailbox.test";
  if (development ? hostname !== "localhost" && origin !== env.STAGE_PASSKEY_ORIGIN
                  : origin !== "https://mail.relnets.com") denied();
  return {origin, rpID:hostname};
}

export function findKey(env: Env, id: string) {
  return env.WEBMAIL_DB.prepare("SELECT * FROM mail_passkeys WHERE user_id=?").bind(id).first<Key>();
}

export async function beginFactor(request:Request, env:Env, purpose:Purpose,
  user:{id:string;login:string;password_hash:string|null}, sessionId="", key:Key|null=null, ticket=randomToken()) {
  const {rpID} = relyingParty(request,env);
  if (!user.password_hash || (purpose === "enroll") !== !key) denied();
  const recovery = key ? null : randomToken();
  const options = key ? await generateAuthenticationOptions({
    rpID, allowCredentials:[{id:key.credential_id}], userVerification:"required", timeout:90000
  }) : await generateRegistrationOptions({
    rpID, rpName:"RelNets Mail", userName:user.login, userID:new TextEncoder().encode(user.id),
    authenticatorSelection:{userVerification:"required",residentKey:"preferred"},
    attestationType:"none", supportedAlgorithmIDs:[-7,-257], timeout:90000
  });
  await env.WEBMAIL_DB.prepare(`INSERT OR REPLACE INTO mail_challenges
    (user_id,purpose,ticket_hash,challenge,session_id,credential_id,password_stamp,rescue_hash,expires_at)
    VALUES(?,?,?,?,?,?,?,?,?)`).bind(user.id,purpose,await sha256(ticket),options.challenge,sessionId,
      key?.credential_id ?? "",await sha256(user.password_hash), recovery ? await sha256(recovery) : null,
      Date.now()+180000).run();
  return json({factor:purpose,options,ticket,...(recovery ? {recovery} : {})},202);
}

export async function finishFactor(request:Request, env:Env, purpose:Purpose, body:Proof,
  sessionId="", owner?:string) {
  const {origin,rpID} = relyingParty(request, env);
  if (typeof body.ticket !== "string" || body.ticket.length !== 43) denied();
  const db = env.WEBMAIL_DB;
  const ticket = await db.prepare(`DELETE FROM mail_challenges
    WHERE ticket_hash=? AND purpose=? AND session_id=? AND expires_at>? RETURNING *`)
    .bind(await sha256(body.ticket),purpose,sessionId,Date.now()).first<Ticket>();
  if (!ticket || (owner && ticket.user_id !== owner)) denied();
  const id = ticket.user_id;
  const user = await db.prepare(`SELECT password_hash FROM users WHERE id=? AND status='active'
    AND (locked_until IS NULL OR locked_until <= ?)`).bind(id,new Date().toISOString()).first<{password_hash:string|null}>();
  if (!user?.password_hash || await sha256(user.password_hash)!==ticket.password_stamp) denied();
  const key = await findKey(env,id);
  if ((key?.credential_id ?? "") !== ticket.credential_id) denied();
  const checks = {expectedChallenge:ticket.challenge,expectedOrigin:origin,expectedRPID:rpID,
    requireUserVerification:true};
  const now = new Date().toISOString();
  let action = "";
  let change: D1PreparedStatement;
  if (purpose === "enroll") {
    if (key || !ticket.rescue_hash) denied();
    const result = await verifyRegistrationResponse({...checks, response:body.credential as RegistrationResponseJSON,
      supportedAlgorithmIDs:[-7,-257]}).catch(denied);
    if (!result.verified || !result.registrationInfo?.userVerified) denied();
    const registered = result.registrationInfo.credential;
    change = db.prepare(`INSERT OR IGNORE INTO mail_passkeys
      (user_id,credential_id,public_key,counter,rescue_hash,created_at)
      SELECT ?,?,?,?,?,? WHERE EXISTS (SELECT 1 FROM sessions WHERE id=? AND user_id=? AND revoked_at IS NULL)
      AND EXISTS (SELECT 1 FROM users WHERE id=? AND status='active' AND password_hash=?)`)
      .bind(id,registered.id,bytesToBase64Url(registered.publicKey),registered.counter,
        ticket.rescue_hash,now,sessionId,id,id,user.password_hash);
    action = "auth.mfa_enabled";
  } else {
    if (!key) denied();
    if (purpose === "login" && typeof body.recovery === "string") {
      if (body.recovery.length!==43 || await sha256(body.recovery)!==key.rescue_hash) denied();
      action = "auth.mfa_recovered";
    } else {
      const response = body.credential as AuthenticationResponseJSON;
      if (response?.id !== key.credential_id) denied();
      const result = await verifyAuthenticationResponse({...checks,response,
        credential:{id:key.credential_id,publicKey:new Uint8Array(base64UrlToBytes(key.public_key)),counter:key.counter}
      }).catch(denied);
      if (!result.verified || !result.authenticationInfo.userVerified) denied();
      if (purpose === "login") {
        const updated = await db.prepare("UPDATE mail_passkeys SET counter=? WHERE user_id=? AND credential_id=? AND counter=?")
          .bind(result.authenticationInfo.newCounter,id,key.credential_id,key.counter).run();
        if (updated.meta.changes !== 1) denied();
        return {id, credential:key.credential_id, password:user.password_hash};
      }
      action = "auth.mfa_removed";
    }
    change = db.prepare(`DELETE FROM mail_passkeys WHERE user_id=? AND credential_id=? AND rescue_hash=?
      AND EXISTS (SELECT 1 FROM users WHERE id=? AND status='active' AND password_hash=?)
      AND (?='' OR EXISTS (SELECT 1 FROM sessions WHERE id=? AND user_id=? AND revoked_at IS NULL))`)
      .bind(id,key.credential_id,key.rescue_hash,id,user.password_hash,sessionId,sessionId,id);
  }
  // Bind the audit and session revocations to a successful state transition.
  const auditId = crypto.randomUUID();
  const [changed] = await db.batch([change,
    db.prepare(`INSERT INTO audit_logs(id,actor_user_id,action,resource_type,resource_id,created_at)
      SELECT ?,?,?,'user',?,? WHERE changes()=1`).bind(auditId,id,action,id,now),
    db.prepare(`UPDATE sessions SET revoked_at=?, revocation_reason='mfa_changed'
      WHERE user_id=? AND id<>? AND revoked_at IS NULL AND EXISTS (SELECT 1 FROM audit_logs WHERE id=?)`)
      .bind(now,id,sessionId,auditId)
  ]);
  if (changed.meta.changes !== 1) denied();
  return {id,credential:"",password:user.password_hash};
}
