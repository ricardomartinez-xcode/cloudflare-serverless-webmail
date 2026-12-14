import { json } from "./utils";

const MAX_BYTES = 4 * 1024 * 1024;
// Fixed dedicated destination. Never derive host or path from message content.
const SCANNER = "https://mail-engine.relnets.com/v1/scan";

export function attachmentScanEnabled(env: Env): boolean {
  return env.MAIL_ENGINE_SCAN_ENABLED === "true";
}

export function scannerUnavailable(): Response {
  return json({code:"attachment_quarantined",error:"Archivo retenido: análisis antivirus pendiente o no disponible."},503);
}

/** Returns a denial or null, never accepts a verdict for different bytes. */
export async function verifyAttachmentScan(env: Env, bytes: ArrayBuffer, fetcher: typeof fetch = fetch): Promise<Response|null> {
  if (!attachmentScanEnabled(env)) return null;
  if (!bytes.byteLength || bytes.byteLength > MAX_BYTES || !env.MAIL_ENGINE_TOKEN ||
      !env.MAIL_ENGINE_ACCESS_CLIENT_ID || !env.MAIL_ENGINE_ACCESS_CLIENT_SECRET) return scannerUnavailable();
  try {
    const sha = Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",bytes)),b=>b.toString(16).padStart(2,"0")).join("");
    const result = await fetcher(SCANNER,{
      method:"POST",redirect:"error",signal:AbortSignal.timeout(45_000),
      headers:{
        "Authorization":"Bearer "+env.MAIL_ENGINE_TOKEN,
        "CF-Access-Client-Id":env.MAIL_ENGINE_ACCESS_CLIENT_ID,
        "CF-Access-Client-Secret":env.MAIL_ENGINE_ACCESS_CLIENT_SECRET,
        "Content-Type":"application/octet-stream","Accept":"application/json"
      },
      body:bytes
    });
    if (result.status!==200 || !result.headers.get("content-type")?.toLowerCase().startsWith("application/json")) return scannerUnavailable();
    const reader = result.body?.getReader();
    if (!reader) return scannerUnavailable();
    const data = new Uint8Array(2048);
    let n=0;
    try {
      while (true) {
        const {done,value}=await reader.read();
        if (done) break;
        if (n+value.length>data.length) {await reader.cancel();return scannerUnavailable();}
        data.set(value,n);n+=value.length;
      }
    } finally {reader.releaseLock();}
    const verdict = JSON.parse(new TextDecoder().decode(data.subarray(0,n))) as {verdict?:unknown;sha256?:unknown};
    if (!verdict || verdict.sha256!==sha) return scannerUnavailable();
    if (verdict.verdict==="infected") return json({code:"attachment_infected",error:"Archivo bloqueado por el antivirus."},415);
    return verdict.verdict==="clean" ? null : scannerUnavailable();
  } catch {
    return scannerUnavailable();
  }
}

export const MAX_SCANNABLE_ATTACHMENT_BYTES = MAX_BYTES;
