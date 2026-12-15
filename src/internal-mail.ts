import { resolveActiveRecipient, routingMode } from "./authorization";
import { HttpError, isDomainAddress, makeSnippet } from "./utils";
import type { StoredBody } from "./types";

export interface InternalRecipient {
  id: string;
  address: string;
  requested: string[];
}

/** Only explicitly configured, hosted domains are eligible. Never relay an unknown local address. */
export async function planInternalMail(env: Env, recipients: string[], internalOnly = false): Promise<InternalRecipient[] | null> {
  if (!internalOnly && env.INTERNAL_MAIL_ENABLED !== "true") return null;
  const domains = String((env as Env & {MAIL_DOMAINS?: string}).MAIL_DOMAINS || env.MAIL_DOMAIN || "")
    .split(",").map(x => x.trim().toLowerCase()).filter(Boolean);
  const local = recipients.filter(a => domains.some(d => isDomainAddress(a,d)));
  if (!local.length) return null;
  // Mixed delivery is intentionally fail-closed until per-recipient external outcomes exist.
  if (local.length !== recipients.length) {
    throw new HttpError(400, "Envía los destinatarios internos y externos en mensajes separados.", "mixed_delivery_not_supported");
  }
  if (local.length > 5) throw new HttpError(429, "Máximo 5 destinatarios internos por mensaje.", "internal_recipient_limit");
  const targets = new Map<string,InternalRecipient>();
  for (const address of local) {
    const target = await resolveActiveRecipient(env,address);
    if (!target) throw new HttpError(400,"Uno o más destinatarios internos no están disponibles.","internal_recipient_unavailable");
    const previous = targets.get(target.id);
    if (previous) previous.requested.push(address);
    else targets.set(target.id,{id:target.id,address:target.address,requested:[address]});
  }
  return [...targets.values()];
}

type LocalAttachment = {filename:string;mimeType:string;content:ArrayBuffer};
interface LocalMessage {
  from:string; to:string[]; cc:string[]; replyTo:string|null; subject:string; body:StoredBody;
  attachments:LocalAttachment[]; now:string; rawSize:number; messageId:string;
}

/** Same routing precedence as resolveActiveRecipient; checked again inside the D1 write transaction. */
function recipientGuard(env: Env, address: string, targetId: string): D1PreparedStatement {
  const mode = routingMode(env);
  const [local, domain] = address.split("@");
  const base = local.includes("+") ? local.split("+")[0]+"@"+domain : "";
  const live = "m.status='active' AND m.deleted_at IS NULL AND p.status='active' AND p.mode=?";
  const join = " JOIN mailbox_provisioning p ON p.mailbox_id=m.id AND p.provider='cloudflare_email_routing'";
  const exact = `SELECT m.id FROM mailboxes m${join} WHERE m.address=? COLLATE NOCASE AND ${live} LIMIT 1`;
  const alias = `SELECT m.id FROM mailbox_aliases a JOIN mailboxes m ON m.id=a.mailbox_id${join} WHERE a.address=? COLLATE NOCASE AND ${live} LIMIT 1`;
  // A NOT NULL failure rolls back the entire batch if routing has changed. No new table required.
  return env.WEBMAIL_DB.prepare(`INSERT INTO messages(id,mailbox,direction,sender,envelope_sender,body_key,received_at,delivery_status)
    SELECT ?, NULL, 'inbound', '', '', '', ?, 'received'
    WHERE COALESCE((${exact}),(${alias}),
      CASE WHEN ?='catch_all' AND ?<>'' THEN COALESCE(
        (${exact.replace("LIMIT 1","AND m.plus_addressing=1 LIMIT 1")}),
        (${alias.replace("LIMIT 1","AND m.plus_addressing=1 LIMIT 1")})
      ) END,'') <> ?`)
    .bind(crypto.randomUUID(),new Date().toISOString(),address,mode,address,mode,mode,base,base,mode,base,mode,targetId);
}

/** Separate object keys per mailbox: retention of one copy cannot delete another. */
export async function prepareInternalCopies(
  env:Env, targets:InternalRecipient[], message:LocalMessage, keys:string[]
):Promise<D1PreparedStatement[]> {
  const body = JSON.stringify(message.body);
  const bytes = new TextEncoder().encode(body).byteLength + message.attachments.reduce((n,a)=>n+a.content.byteLength,0);
  if (bytes * (targets.length+1) > 8 * 1024 * 1024) {
    throw new HttpError(413,"El tamaño total de las copias internas supera el límite.","internal_fanout_limit");
  }
  const statements:D1PreparedStatement[]=[];
  for (const target of targets) {
    const id=crypto.randomUUID();
    const key=`bodies/inbound/${message.now.slice(0,10)}/${id}.json`;
    keys.push(key);
    await env.MAIL_STORE.put(key,body,{httpMetadata:{contentType:"application/json; charset=utf-8"}});
    for (const address of target.requested) statements.push(recipientGuard(env,address,target.id));
    statements.push(env.WEBMAIL_DB.prepare(`INSERT INTO messages
      (id,mailbox_id,mailbox,direction,sender,envelope_sender,reply_to,to_json,cc_json,bcc_json,subject,snippet,
       body_key,message_id,received_at,raw_size,recipient_count,attachment_count,is_read,delivery_status,body_truncated)
      VALUES (?,?,?,'inbound',?,?,?,?,?,'[]',?,?,?,?,?,?,?,?,0,'received',0)`)
      .bind(id,target.id,target.address,message.from,message.from,message.replyTo,JSON.stringify(message.to),
        JSON.stringify(message.cc),message.subject,makeSnippet(message.body.text),key,message.messageId,message.now,
        message.rawSize,message.to.length+message.cc.length,message.attachments.length));
    for (const a of message.attachments) {
      const aid=crypto.randomUUID();
      const objectKey=`attachments/${id}/${aid}-${a.filename}`;
      keys.push(objectKey);
      await env.MAIL_STORE.put(objectKey,a.content,{httpMetadata:{contentType:a.mimeType}});
      statements.push(env.WEBMAIL_DB.prepare(`INSERT INTO attachments
        (id,message_id,filename,mime_type,byte_size,object_key,content_id,disposition)
        VALUES (?,?,?,?,?,?,NULL,'attachment')`)
        .bind(aid,id,a.filename,a.mimeType,a.content.byteLength,objectKey));
    }
  }
  return statements;
}
