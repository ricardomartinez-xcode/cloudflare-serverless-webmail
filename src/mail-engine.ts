import { json } from "./utils";

export const MAX_SCANNABLE_ATTACHMENT_BYTES = 4 * 1024 * 1024;
const ORIGIN = "https://mail-engine.relnets.com";
const encode = new TextEncoder();
export type Verdict = "clean"|"infected"|"unavailable";

export function attachmentScanEnabled(env: Env): boolean {
  return env.MAIL_ENGINE_SCAN_ENABLED === "true";
}
export function scannerUnavailable(): Response {
  return json({code:"attachment_quarantined",error:"Archivo retenido: análisis antivirus pendiente o no disponible."},503);
}
export function scanDenial(verdict: Verdict): Response|null {
  if (verdict==="clean") return null;
  if (verdict==="infected") return json({code:"attachment_infected",error:"Archivo bloqueado por el antivirus."},415);
  return scannerUnavailable();
}
export async function attachmentDigest(bytes: ArrayBuffer): Promise<string> {
  return Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",bytes)),b=>b.toString(16).padStart(2,"0")).join("");
}
function configured(env: Env): boolean {
  return !!(env.MAIL_ENGINE_TOKEN && env.MAIL_ENGINE_ACCESS_CLIENT_ID && env.MAIL_ENGINE_ACCESS_CLIENT_SECRET);
}

async function callOrigin(env: Env, path: "/v1/health"|"/v1/scan", bytes: ArrayBuffer,
  fetcher: typeof fetch): Promise<{status:number;value?:{ok?:unknown;scannerConfigured?:unknown;verdict?:unknown;sha256?:unknown}}> {
  if (!configured(env)) return {status:0};
  try {
    const result = await fetcher(ORIGIN+path,{
      // Do not follow redirects or forward private credentials to another host.
      method:"POST",redirect:"manual",signal:AbortSignal.timeout(40_000),
      headers:{
        "Authorization":"Bearer "+env.MAIL_ENGINE_TOKEN,
        "CF-Access-Client-Id":env.MAIL_ENGINE_ACCESS_CLIENT_ID!,
        "CF-Access-Client-Secret":env.MAIL_ENGINE_ACCESS_CLIENT_SECRET!,
        "Content-Type":"application/octet-stream","Accept":"application/json"
      },
      body:bytes
    });
    const status=result.status;
    if (status!==200 || !result.headers.get("content-type")?.toLowerCase().startsWith("application/json")) {
      await result.body?.cancel().catch(()=>{});
      return {status};
    }
    const reader=result.body?.getReader();
    if (!reader) return {status};
    const data=new Uint8Array(2048);
    let n=0;
    try {
      while (true) {
        const {done,value}=await reader.read();
        if (done) break;
        if (n+value.length>data.length) {await reader.cancel();return {status};}
        data.set(value,n);n+=value.length;
      }
    } finally {reader.releaseLock();}
    try {
      const value=JSON.parse(new TextDecoder().decode(data.subarray(0,n)));
      return value && typeof value==="object" && !Array.isArray(value) ? {status,value} : {status};
    } catch { return {status}; }
  } catch { return {status:0}; }
}
export async function scanAttachmentBytes(env: Env, bytes: ArrayBuffer, sha: string,
  fetcher: typeof fetch=fetch): Promise<{verdict:Verdict;status:number}> {
  if (!bytes.byteLength || bytes.byteLength>MAX_SCANNABLE_ATTACHMENT_BYTES) return {verdict:"unavailable",status:0};
  const result=await callOrigin(env,"/v1/scan",bytes,fetcher);
  const verdict=result.value?.sha256===sha ? result.value.verdict : undefined;
  return {verdict:verdict==="clean"||verdict==="infected"?verdict:"unavailable",status:result.status};
}
export async function verifyAttachmentScan(env: Env, bytes: ArrayBuffer, fetcher: typeof fetch=fetch): Promise<Response|null> {
  if (!attachmentScanEnabled(env)) return null;
  if (!bytes.byteLength || bytes.byteLength>MAX_SCANNABLE_ATTACHMENT_BYTES || !configured(env)) return scannerUnavailable();
  return scanDenial((await scanAttachmentBytes(env,bytes,await attachmentDigest(bytes),fetcher)).verdict);
}

/** Fixed synthetic fixtures only; no request-supplied URL, content, mailbox or object. */
export async function probeMailEngine(env: Env, fetcher:typeof fetch=fetch) {
  // A non-empty fixed-length payload survives proxy normalization of POST
  // requests; the origin intentionally requires a unique Content-Length.
  const h=await callOrigin(env,"/v1/health",encode.encode("{}").buffer,fetcher);
  if (h.value?.ok!==true || h.value.scannerConfigured!==true) {
    return {ok:false,health_status:h.status,clean_status:0,infected_status:0};
  }
  const clean=encode.encode("RelNets synthetic transport check").buffer;
  const cleanResult=await scanAttachmentBytes(env,clean,await attachmentDigest(clean),fetcher);
  if (cleanResult.verdict!=="clean") return {ok:false,health_status:h.status,clean_status:cleanResult.status,infected_status:0};
  const eicar=encode.encode("X5O!P%@AP[4\\PZX54(P^)7CC)7}$EICAR-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*").buffer;
  const infected=await scanAttachmentBytes(env,eicar,await attachmentDigest(eicar),fetcher);
  return {ok:infected.verdict==="infected",health_status:h.status,clean_status:cleanResult.status,infected_status:infected.status};
}

export async function readEngineProbe(env: Env) {
  return env.WEBMAIL_DB.prepare("SELECT attempted_at,completed_at,status,health_status,clean_status,infected_status FROM mail_engine_probes WHERE id=1").first();
}
export async function runEngineProbe(env: Env, intervalSeconds=600, fetcher:typeof fetch=fetch) {
  const now=Math.floor(Date.now()/1000);
  const claimed=await env.WEBMAIL_DB.prepare(
    "INSERT INTO mail_engine_probes(id,attempted_at,status) VALUES(1,?,'running') ON CONFLICT(id) DO UPDATE SET attempted_at=excluded.attempted_at,completed_at=NULL,status='running',health_status=NULL,clean_status=NULL,infected_status=NULL WHERE attempted_at<=? RETURNING id"
  ).bind(now,now-intervalSeconds).first();
  if (!claimed) return {attempted:false,result:await readEngineProbe(env)};
  const result=await probeMailEngine(env,fetcher);
  await env.WEBMAIL_DB.prepare(
    "UPDATE mail_engine_probes SET completed_at=?,status=?,health_status=?,clean_status=?,infected_status=? WHERE id=1 AND attempted_at=?"
  ).bind(Math.floor(Date.now()/1000),result.ok?"ok":"failed",result.health_status,result.clean_status,result.infected_status,now).run();
  return {attempted:true,result:await readEngineProbe(env)};
}
