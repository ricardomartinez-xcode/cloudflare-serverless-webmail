import { idleTtl, readJsonObject } from "./auth";
import type { Principal, SessionRow } from "./types";
import { isUuid, json } from "./utils";

type ListedSession = Pick<SessionRow, "id" | "created_at" | "expires_at" | "last_seen_at" | "user_agent">;

function deviceLabel(agent: string): string {
  // User-agent is an untrusted hint. Return only fixed labels, never the raw header.
  const browser = /Edg(?:e|A|iOS)?\//i.test(agent) ? "Edge"
    : /Firefox\/|FxiOS\//i.test(agent) ? "Firefox"
    : /OPR\//i.test(agent) ? "Opera"
    : /Chrome\/|CriOS\//i.test(agent) ? "Chrome"
    : /Safari\//i.test(agent) ? "Safari" : "Navegador desconocido";
  const os = /iPhone|iPod/i.test(agent) ? "iOS" : /iPad/i.test(agent) ? "iPadOS"
    : /Android/i.test(agent) ? "Android" : /Windows/i.test(agent) ? "Windows"
    : /CrOS/i.test(agent) ? "ChromeOS" : /Macintosh/i.test(agent) ? "macOS"
    : /Linux/i.test(agent) ? "Linux" : "";
  return os ? browser + " · " + os : browser;
}

const active = "user_id = ? AND revoked_at IS NULL AND expires_at > ? AND last_seen_at > ?";

export async function accountSessions(request: Request, env: Env, principal: Principal): Promise<Response> {
  const db = env.WEBMAIL_DB;
  const {sessionId, user} = principal;
  const timestamp = Date.now();
  const now = new Date(timestamp).toISOString();
  const cutoff = new Date(timestamp - idleTtl(env) * 1000).toISOString();
  if (request.method === "GET") {
    const [list, events] = await db.batch([
      db.prepare(`SELECT id, created_at, expires_at, last_seen_at, user_agent FROM sessions
        WHERE ${active} ORDER BY (id = ?) DESC, last_seen_at DESC, id LIMIT 20`)
        .bind(user.id, now, cutoff, sessionId),
      db.prepare(`SELECT action, created_at AS at FROM audit_logs
        WHERE (actor_user_id = ? AND action IN (
          'auth.login_succeeded','auth.oidc_login_succeeded','auth.oidc_linked','auth.oidc_unlinked','auth.logout','auth.logout_all',
          'auth.mfa_enabled','auth.mfa_removed','auth.mfa_recovered','auth.session_revoked','auth.password_changed','auth.recovery_code_consumed'))
        OR (resource_type = 'user' AND resource_id = ? AND action = 'auth.login_failed')
        ORDER BY created_at DESC, id DESC LIMIT 12`).bind(user.id, user.id)
    ]);
    return json({
      sessions: (list.results as ListedSession[]).map(row => ({
        current: row.id === sessionId,
        // The random database key is distinct from the session cookie. Never put it in a URL.
        ...(row.id === sessionId ? {} : {id:row.id}),
        device:deviceLabel(row.user_agent),
        createdAt:row.created_at, lastSeenAt:row.last_seen_at, expiresAt:row.expires_at,
        idleExpiresAt:new Date(Math.min(Date.parse(row.expires_at), Date.parse(row.last_seen_at)+idleTtl(env)*1000)).toISOString()
      })),
      events: events.results
    });
  }
  if (request.method !== "POST") return json({error:"Método no permitido."},405);

  const body = await readJsonObject<{target?:unknown}>(request);
  const target = body.target;
  if (Object.keys(body).length !== 1 || typeof target !== "string" ||
      (target !== "others" && !isUuid(target))) {
    return json({error:"Selección de sesión no válida."},400);
  }
  // The caller must still own a live session at the time the batch executes.
  // The identical predicate binds both audit and revocation to the same account.
  const where = `${active} AND id <> ? AND EXISTS (
    SELECT 1 FROM sessions AS caller WHERE caller.id = ? AND ${active}
  )` + (target === "others" ? "" : " AND id = ?");
  const args = [user.id,now,cutoff,sessionId,sessionId,user.id,now,cutoff];
  if (target !== "others") args.push(target);
  const [, update] = await db.batch([
    db.prepare(`INSERT INTO audit_logs (id, actor_user_id, action, resource_type, resource_id, created_at)
      SELECT ?, ?, 'auth.session_revoked', 'session', ?, ?
      WHERE EXISTS (SELECT 1 FROM sessions WHERE ${where})`)
      .bind(crypto.randomUUID(),user.id,target === "others" ? null : target,now,...args),
    db.prepare(`UPDATE sessions SET revoked_at = ?, revocation_reason = 'user_revoked'
      WHERE ${where}`).bind(now,...args)
  ]);
  if (!update.meta.changes && target !== "others") return json({error:"La sesión ya no está disponible."},404);
  return json({revoked:update.meta.changes});
}
