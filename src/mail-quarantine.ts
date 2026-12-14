import { attachmentDigest, attachmentScanEnabled, MAX_SCANNABLE_ATTACHMENT_BYTES, scanAttachmentBytes, scanDenial, scannerUnavailable } from "./mail-engine";
import { contentBlock } from "./attachment-policy";

const nowSeconds=()=>Math.floor(Date.now()/1000);
const CACHE_SECONDS=300;
const RETRY_SECONDS=900;
const LEASE_SECONDS=120;
type ScanRow={attachment_id:string;digest:string;state:"pending"|"scanning"|"clean"|"infected";updated_at:number;retry_at:number;lease:string|null;lease_until:number};

/** Reserve at most one origin request concurrently, across all Worker instances. */
async function claim(env:Env,id:string,sha:string,now:number):Promise<string|null>{
  const lease=crypto.randomUUID();
  const row=await env.WEBMAIL_DB.prepare(
    `UPDATE mail_engine_scans SET state='scanning',lease=?,lease_until=?,updated_at=?
    WHERE attachment_id=? AND digest=? AND retry_at<=? AND (state='pending' OR (state='scanning' AND lease_until<=?) OR (state='clean' AND updated_at<=?))
      AND NOT EXISTS(SELECT 1 FROM mail_engine_scans WHERE state='scanning' AND lease_until>?)
    RETURNING attachment_id`
  ).bind(lease,now+LEASE_SECONDS,now,id,sha,now,now,now-CACHE_SECONDS,now).first();
  return row?lease:null;
}
async function reserve(env:Env,bytes:number):Promise<boolean>{
  if (bytes<1||bytes>MAX_SCANNABLE_ATTACHMENT_BYTES) return false;
  const day=new Date().toISOString().slice(0,10);
  const row=await env.WEBMAIL_DB.prepare(
    `INSERT INTO mail_engine_budget(day,attempts,bytes) VALUES(?,1,?)
    ON CONFLICT(day) DO UPDATE SET attempts=attempts+1,bytes=bytes+excluded.bytes
    WHERE attempts<60 AND bytes+excluded.bytes<=125829120 RETURNING attempts`
  ).bind(day,bytes).first();
  return !!row;
}
async function finish(env:Env,id:string,sha:string,lease:string,verdict:"clean"|"infected"|"unavailable"){
  const now=nowSeconds();
  return env.WEBMAIL_DB.prepare(
    "UPDATE mail_engine_scans SET state=?,updated_at=?,retry_at=?,lease=NULL,lease_until=0 WHERE attachment_id=? AND digest=? AND lease=? AND state='scanning'"
  ).bind(verdict==="unavailable"?"pending":verdict,now,verdict==="unavailable"?now+RETRY_SECONDS:now,id,sha,lease).run();
}

/** Called only after mailbox authorization and immutable exact-byte read. */
export async function checkQuarantinedAttachment(env:Env,id:string,bytes:ArrayBuffer,fetcher:typeof fetch=fetch):Promise<Response|null>{
  if (!attachmentScanEnabled(env)) return null;
  if (!bytes.byteLength||bytes.byteLength>MAX_SCANNABLE_ATTACHMENT_BYTES) return scannerUnavailable();
  try {
    const now=nowSeconds(),sha=await attachmentDigest(bytes);
    await env.WEBMAIL_DB.prepare(
      `INSERT INTO mail_engine_scans(attachment_id,digest,state,updated_at,retry_at) VALUES(?,?,'pending',?,?)
       ON CONFLICT(attachment_id) DO UPDATE SET digest=excluded.digest,state='pending',updated_at=excluded.updated_at,retry_at=excluded.retry_at,lease=NULL,lease_until=0
       WHERE digest<>excluded.digest AND (state<>'scanning' OR lease_until<=?)`
    ).bind(id,sha,now,now,now).run();
    const row=await env.WEBMAIL_DB.prepare("SELECT * FROM mail_engine_scans WHERE attachment_id=? AND digest=?").bind(id,sha).first<ScanRow>();
    if (!row) return scannerUnavailable();
    if (row.state==="infected") return scanDenial("infected");
    if (row.state==="clean" && row.updated_at>now-CACHE_SECONDS) return null;
    const lease=await claim(env,id,sha,now);
    if (!lease) return scannerUnavailable();
    let verdict:"clean"|"infected"|"unavailable"="unavailable";
    try {
      if (await reserve(env,bytes.byteLength)) verdict=(await scanAttachmentBytes(env,bytes,sha,fetcher)).verdict;
    } finally {
      const saved=await finish(env,id,sha,lease,verdict);
      if (saved.meta.changes!==1) verdict="unavailable";
    }
    return scanDenial(verdict);
  } catch { return scannerUnavailable(); }
}

/** At most one previously requested pending job each existing scheduled invocation.
 * Never scan a different object or a disabled/deleted mailbox. */
export async function retryQuarantine(env:Env){
  if (!attachmentScanEnabled(env)) return;
  const now=nowSeconds();
  const row=await env.WEBMAIL_DB.prepare(
    `SELECT s.attachment_id,s.digest,a.object_key,a.byte_size,a.filename,a.mime_type
      FROM mail_engine_scans s JOIN attachments a ON a.id=s.attachment_id
      JOIN messages m ON m.id=a.message_id JOIN mailboxes b ON b.id=m.mailbox_id
      JOIN mailbox_provisioning p ON p.mailbox_id=b.id AND p.provider='cloudflare_email_routing'
      WHERE s.retry_at<=? AND (s.state='pending' OR (s.state='scanning' AND s.lease_until<=?))
      AND b.status='active' AND b.deleted_at IS NULL AND p.status='active' AND a.byte_size BETWEEN 1 AND ?
      ORDER BY s.retry_at LIMIT 1`
  ).bind(now,now,MAX_SCANNABLE_ATTACHMENT_BYTES).first<{attachment_id:string;digest:string;object_key:string;byte_size:number;filename:string;mime_type:string}>();
  if (!row) return;
  const defer=()=>env.WEBMAIL_DB.prepare(
    "UPDATE mail_engine_scans SET retry_at=? WHERE attachment_id=? AND digest=? AND (state='pending' OR (state='scanning' AND lease_until<=?))"
  ).bind(now+86400,row.attachment_id,row.digest,now).run();
  const object=await env.MAIL_STORE.get(row.object_key);
  if (!object) {await defer();return;}
  if (object.size!==row.byte_size) {await object.body.cancel();await defer();return;}
  const bytes=await object.arrayBuffer();
  if (bytes.byteLength!==row.byte_size||await attachmentDigest(bytes)!==row.digest||contentBlock(row.filename,row.mime_type,new Uint8Array(bytes,0,Math.min(bytes.byteLength,16)))) {await defer();return;}
  await checkQuarantinedAttachment(env,row.attachment_id,bytes);
}
