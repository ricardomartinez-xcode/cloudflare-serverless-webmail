import { mailDomains } from "./domains";
import { HttpError } from "./utils";

export interface Smtp2goMessage {
  from: string;
  to: string[];
  cc: string[];
  bcc: string[];
  replyTo?: string;
  subject: string;
  text: string;
  attachments: { filename: string; mimeType: string; content: ArrayBuffer }[];
}

const DAY_LIMIT = 180;
const MONTH_LIMIT = 900;
export const SMTP2GO_RESERVE = 100;

function senderDomains(env: Env): string[] {
  return (env.SMTP2GO_SENDER_DOMAINS || "").split(",").map(s => s.trim().toLowerCase()).filter(Boolean);
}

/** Default off. When on, an unconfigured sender is blocked rather than silently routed elsewhere. */
export function smtp2goEnabled(env: Env, sender: string): boolean {
  if (env.SMTP2GO_ENABLED !== "true") return false;
  const domain = sender.split("@").at(-1)?.toLowerCase();
  const allow = senderDomains(env);
  if (!env.SMTP2GO_API_KEY || !domain || !allow.includes(domain)) {
    throw new HttpError(503, "SMTP2GO is not configured for this sender");
  }
  return true;
}

export function reserveSmtp2go(env: Env, id: string, recipients: number): D1PreparedStatement {
  return env.WEBMAIL_DB.prepare(
    `INSERT INTO smtp2go_attempts(message_id, attempted_at, recipient_count)
     SELECT ?, clock.now_s,
       CASE WHEN ? BETWEEN 1 AND 100
         AND ? + COALESCE((SELECT SUM(recipient_count) FROM smtp2go_attempts
           WHERE attempted_at >= clock.now_s - 86400), 0) <= ${DAY_LIMIT}
         AND ? + COALESCE((SELECT SUM(recipient_count) FROM smtp2go_attempts
           WHERE attempted_at >= clock.now_s - 2678400), 0) <= ${MONTH_LIMIT}
       THEN ? ELSE 0 END
     FROM (SELECT CAST(strftime('%s','now') AS INTEGER) AS now_s) AS clock`
  ).bind(id, recipients, recipients, recipients, recipients);
}

function base64(data: ArrayBuffer): string {
  const bytes = new Uint8Array(data);
  const parts: string[] = [];
  for (let i = 0; i < bytes.length; i += 8192) {
    parts.push(String.fromCharCode(...bytes.subarray(i, i + 8192)));
  }
  return btoa(parts.join(""));
}

/** Only send an already-authorized local mailbox's newly composed mail. Never retry automatically. */
export async function sendSmtp2go(env: Env, message: Smtp2goMessage, fetcher: typeof fetch = fetch): Promise<{messageId: string}> {
  if (!smtp2goEnabled(env, message.from)) throw new Error("smtp2go_disabled");
  const response = await fetcher("https://api.smtp2go.com/v3/email/send", {
    method: "POST",
    redirect: "manual",
    signal: AbortSignal.timeout(15000),
    headers: {
      "Content-Type": "application/json",
      "Accept": "application/json",
      "X-Smtp2go-Api-Key": env.SMTP2GO_API_KEY!
    },
    body: JSON.stringify({
      sender: message.from,
      to: message.to,
      cc: message.cc,
      bcc: message.bcc,
      subject: message.subject,
      text_body: message.text,
      ...(message.replyTo ? { custom_headers: [{ header: "Reply-To", value: message.replyTo }] } : {}),
      ...(message.attachments.length ? { attachments: message.attachments.map(a => ({
        filename: a.filename, mimetype: a.mimeType, fileblob: base64(a.content)
      })) } : {})
    })
  });
  if (!response.ok) {
    await response.body?.cancel().catch(()=>{});
    throw new Error("smtp2go_response_unconfirmed");
  }
  const body = await response.json<{data?: {succeeded?: number; failed?: number; email_id?: string}}>();
  const data = body.data;
  if (!data || data.failed !== 0 || data.succeeded !== message.to.length + message.cc.length + message.bcc.length ||
      typeof data.email_id !== "string" || !/^[A-Za-z0-9._-]{1,200}$/.test(data.email_id)) {
    throw new Error("smtp2go_response_unconfirmed");
  }
  return {messageId: data.email_id};
}

// Read-only, fixed endpoint. Never display or log a provider response body.
export async function smtp2goCycle(env:Env,fetcher:typeof fetch=fetch):Promise<{used:number;remaining:number;maximum:number}|null>{
  if(!env.SMTP2GO_API_KEY)return null;
  try{
    const r=await fetcher("https://api.smtp2go.com/v3/stats/email_cycle",{
      method:"POST",redirect:"manual",signal:AbortSignal.timeout(8000),
      headers:{"Content-Type":"application/json","Accept":"application/json","X-Smtp2go-Api-Key":env.SMTP2GO_API_KEY},
      body:"{}"
    });
    if(!r.ok||!r.body){await r.body?.cancel().catch(()=>{});return null;}
    const reader=r.body.getReader(),data=new Uint8Array(4096);
    let n=0;
    try{
      while(true){
        const {done,value}=await reader.read();
        if(done)break;
        if(n+value.length>data.length){await reader.cancel();return null;}
        data.set(value,n);n+=value.length;
      }
    }finally{reader.releaseLock()}
    const d=JSON.parse(new TextDecoder().decode(data.subarray(0,n)))?.data;
    if(!d||d.cycle_max!==1000||!Number.isSafeInteger(d.cycle_used)||!Number.isSafeInteger(d.cycle_remaining)||
       d.cycle_used<0||d.cycle_remaining<0||d.cycle_used+d.cycle_remaining!==d.cycle_max)return null;
    return {used:d.cycle_used,remaining:d.cycle_remaining,maximum:d.cycle_max};
  }catch{return null;}
}

// Diagnostic snapshot. The send path still checks the live cycle and reserves in D1.
export async function smtp2goBudget(env: Env, cycle: Awaited<ReturnType<typeof smtp2goCycle>>) {
  const counts = await env.WEBMAIL_DB.prepare(`
    SELECT COALESCE(SUM(CASE WHEN attempted_at >= unixepoch()-86400 THEN recipient_count ELSE 0 END),0) AS dayUsed,
           COALESCE(SUM(recipient_count),0) AS monthUsed
    FROM smtp2go_attempts WHERE attempted_at >= unixepoch()-2678400
  `).first<{dayUsed:number; monthUsed:number}>();
  if (!counts) throw new HttpError(503,"No se pudo leer la cuota de envío.");
  const allow = senderDomains(env);
  const domains = mailDomains(env).filter(domain => allow.includes(domain));
  const remaining = cycle ? Math.max(0, Math.min(
    DAY_LIMIT-counts.dayUsed, MONTH_LIMIT-counts.monthUsed, cycle.remaining-SMTP2GO_RESERVE
  )) : null;
  return {
    domains, dayLimit:DAY_LIMIT, monthLimit:MONTH_LIMIT, ...counts,
    reserve:SMTP2GO_RESERVE, remaining, individualInternalOnly:true
  };
}
