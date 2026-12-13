import type { Principal } from "./types";
import { json } from "./utils";

const profiles = new Set(["maximum", "balanced", "compatibility"]);

// Called after session, password-change and mutation CSRF checks in index.ts.
export async function privacyPreferences(request: Request, env: Env, principal: Principal): Promise<Response> {
  const userId = principal.user.id;
  if (request.method === "GET") {
    const row = await env.WEBMAIL_DB.prepare(
      "SELECT profile, revision FROM mail_privacy WHERE user_id = ?"
    ).bind(userId).first<{profile:string; revision:number}>();
    return json(row ?? {profile:"balanced", revision:0});
  }
  if (request.method !== "PUT") return json({error:"Método no permitido."}, 405);
  if (request.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== "application/json") {
    return json({error:"Se requiere JSON."}, 415);
  }
  const size = Number(request.headers.get("content-length"));
  if (size > 512) return json({error:"Solicitud demasiado grande."}, 413);
  const reader = request.body?.getReader();
  if (!reader) return json({error:"Faltan preferencias."}, 400);
  const buffer = new Uint8Array(512);
  let length = 0;
  while (true) {
    const {done,value} = await reader.read();
    if (done) break;
    if (length + value.byteLength > buffer.length) {
      await reader.cancel();
      return json({error:"Solicitud demasiado grande."}, 413);
    }
    buffer.set(value, length);
    length += value.byteLength;
  }
  let payload;
  try {
    payload = JSON.parse(new TextDecoder().decode(buffer.subarray(0,length)));
  } catch {
    return json({error:"JSON no válido."}, 400);
  }
  if (!payload || typeof payload !== "object" || Object.keys(payload).length !== 2 ||
      !profiles.has(payload.profile) || !Number.isSafeInteger(payload.revision) ||
      payload.revision < 0 || payload.revision >= Number.MAX_SAFE_INTEGER) {
    return json({error:"Perfil o versión no válidos."}, 400);
  }
  const {profile, revision} = payload;
  // Compare and write in one statement, including a race on first save.
  const statement = revision === 0
    ? env.WEBMAIL_DB.prepare(
      "INSERT INTO mail_privacy(user_id,profile,revision) VALUES(?,?,1) ON CONFLICT(user_id) DO NOTHING"
    ).bind(userId,profile)
    : env.WEBMAIL_DB.prepare(
      "UPDATE mail_privacy SET profile=?, revision=revision+1 WHERE user_id=? AND revision=?"
    ).bind(profile,userId,revision);
  const result = await statement.run();
  if (result.meta.changes !== 1) {
    return json({error:"El perfil cambió en otra sesión. Vuelve a abrir el panel.", code:"privacy_conflict"},409);
  }
  return json({profile,revision:revision+1});
}
