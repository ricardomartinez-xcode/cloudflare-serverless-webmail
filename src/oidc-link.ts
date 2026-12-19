import { authenticateRequest, requestIpHash } from "./auth";
import { mailDomains } from "./domains";
import type { Principal } from "./types";
import { HttpError } from "./utils";

// Require a recent local password login, including its second factor when enrolled.
// Repeat these predicates inside the write to handle revocation during the redirect.
const recent = `FROM users u JOIN sessions s ON s.user_id=u.id
 WHERE u.id=? AND s.id=? AND u.status='active' AND u.must_change_password=0
 AND s.revoked_at IS NULL AND s.expires_at>? AND s.created_at>?
 AND EXISTS(SELECT 1 FROM audit_logs a WHERE a.actor_user_id=u.id
   AND a.resource_type='session' AND a.resource_id=s.id AND a.action='auth.login_succeeded')
 AND NOT EXISTS(SELECT 1 FROM audit_logs x WHERE x.actor_user_id=u.id
   AND x.action='auth.oidc_unlinked' AND x.created_at>=s.created_at)
 AND NOT EXISTS(SELECT 1 FROM tenant_signups t WHERE t.user_id=u.id
   AND (?<>1 OR t.verified_contact_hash NOT LIKE 'native:%'))`;
const eligible = ` AND u.global_role='user' AND u.email=? COLLATE NOCASE
 AND NOT EXISTS(SELECT 1 FROM mail_passkeys p WHERE p.user_id=u.id)`;

function sharedIdentity(env: Env) {
  return String(env.OIDC_ISSUER) === "https://sso.relnets.com/realms/RelNets" ? 1 : 0;
}

function params(p: Principal, now: number, env: Env) {
  return [p.user.id, p.sessionId, new Date(now).toISOString(), new Date(now-300000).toISOString(),sharedIdentity(env)];
}

export async function linkStatus(env: Env, p: Principal, enabled: boolean) {
  const row = await env.WEBMAIL_DB.prepare(`SELECT
    EXISTS(SELECT 1 FROM oidc_identities WHERE user_id=?) AS linked,
    EXISTS(SELECT 1 ${recent}) AS fresh,
    EXISTS(SELECT 1 FROM mail_passkeys WHERE user_id=?) AS mfa,
    EXISTS(SELECT 1 FROM tenant_signups WHERE user_id=? AND (?<>1 OR verified_contact_hash NOT LIKE 'native:%')) AS signup`)
    .bind(p.user.id, ...params(p,Date.now(),env), p.user.id,p.user.id,sharedIdentity(env))
    .first<{linked:number;fresh:number;mfa:number;signup:number}>();
  const linked = !!row?.linked;
  const managed = mailDomains(env).includes(p.user.email.split("@")[1]?.toLowerCase());
  const action = row?.signup ? null : linked ? "unlink" :
    enabled && managed && !row?.mfa && p.user.globalRole==="user" ? "link" : null;
  return {enabled, linked, action, fresh:!!row?.fresh, mfa:!!row?.mfa};
}

function audit(env: Env, p: Principal, action: string, now: number, ip: string) {
  return env.WEBMAIL_DB.prepare(`INSERT INTO audit_logs
    (id,actor_user_id,action,resource_type,resource_id,metadata_json,ip_hash,created_at)
    SELECT ?,?,?,'user',?,'{}',?,? WHERE changes()=1`)
    .bind(crypto.randomUUID(),p.user.id,action,p.user.id,ip,new Date(now).toISOString());
}

export async function linkIdentity(request: Request, env: Env, issuer: string, subject: string,
  email: string, nonce: string, state: string, authenticatedAt?: number) {
  const p = await authenticateRequest(request,env);
  const now = Date.now();
  if (!Number.isSafeInteger(authenticatedAt) || authenticatedAt! < now/1000-300 || authenticatedAt! > now/1000+60 ||
      nonce !== await linkNonce(p,state) || email.toLowerCase() !== p.user.email.toLowerCase() ||
      !mailDomains(env).includes(email.split("@")[1]?.toLowerCase())) {
    throw new HttpError(403,"No se pudo vincular la cuenta.","link_denied");
  }
  const [insert] = await env.WEBMAIL_DB.batch([
    env.WEBMAIL_DB.prepare(`INSERT INTO oidc_identities(issuer,subject,user_id,created_at)
      SELECT ?,?,u.id,? ${recent}${eligible}`)
      .bind(issuer,subject,new Date(now).toISOString(),...params(p,now,env),email),
    audit(env,p,"auth.oidc_linked",now,await requestIpHash(request,env))
  ]);
  if (insert.meta.changes!==1) throw new HttpError(403,"No se pudo vincular la cuenta.","link_denied");
}

// The prefix distinguishes a linking callback from a sign-in, even after logout.
export async function linkNonce(p: Principal, state: string) {
  const bytes = new TextEncoder().encode(JSON.stringify([p.user.id,p.sessionId,state]));
  const hash = new Uint8Array(await crypto.subtle.digest("SHA-256",bytes));
  return "link." + Array.from(hash,b=>b.toString(16).padStart(2,"0")).join("");
}

export async function unlinkIdentity(request: Request, env: Env, p: Principal) {
  const now = Date.now();
  const [removed] = await env.WEBMAIL_DB.batch([
    env.WEBMAIL_DB.prepare(`DELETE FROM oidc_identities WHERE user_id IN (SELECT u.id ${recent})`)
      .bind(...params(p,now,env)),
    audit(env,p,"auth.oidc_unlinked",now,await requestIpHash(request,env)),
    env.WEBMAIL_DB.prepare(`UPDATE sessions SET revoked_at=?,revocation_reason='oidc_unlinked'
      WHERE changes()=1 AND user_id=? AND id<>? AND revoked_at IS NULL`)
      .bind(new Date(now).toISOString(),p.user.id,p.sessionId)
  ]);
  if (removed.meta.changes!==1) throw new HttpError(403,"No se pudo desvincular la cuenta.","unlink_denied");
}
