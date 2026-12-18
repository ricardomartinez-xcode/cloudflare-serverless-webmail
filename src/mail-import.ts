import PostalMime from "postal-mime";
import {requireMailboxRole} from "./authorization";
import {individualOverQuota,enforceIndividualQuota,quotaRejected} from "./individual-quota";
import {isUuid,isValidAddress,json,makeSnippet,normalizeAddress,safeFilename,safeMimeType,textFromHtml,truncateUtf8} from "./utils";
import type {Principal,StoredBody} from "./types";

const MAX=2*1024*1024;
const USER_LIMIT=10, GLOBAL_LIMIT=40;
// Logical raw bytes only; R2 stores raw, decoded body and attachment copies.
const TOTAL_IMPORT_LIMIT=128*1024*1024;
async function reserve(env:Env,bucket:string,limit:number){
  return !!await env.WEBMAIL_DB.prepare(`INSERT INTO mail_import_budget(bucket,day,attempts)
    VALUES(?,?,1) ON CONFLICT(bucket) DO UPDATE SET day=excluded.day,
    attempts=CASE WHEN day=excluded.day THEN attempts+1 ELSE 1 END
    WHERE day<>excluded.day OR attempts<? RETURNING attempts`)
    .bind(bucket,new Date().toISOString().slice(0,10),limit).first();
}
async function bounded(body:ReadableStream<Uint8Array>|null){
  if(!body)return null;
  const reader=body.getReader(),bytes=new Uint8Array(MAX);
  let size=0;
  try{
    for(;;){
      const {done,value}=await reader.read();
      if(done)return size?bytes.slice(0,size).buffer:null;
      if(size+value.byteLength>MAX){await reader.cancel();return null;}
      bytes.set(value,size);size+=value.byteLength;
    }
  }finally{reader.releaseLock();}
}
/** Authenticated archival copy only: no SMTP, no external fetch, no trust in supplied headers. */
export async function importEml(request:Request,env:Env,principal:Principal):Promise<Response>{
  if(env.MAIL_IMPORT_PAUSED==="true") return json({error:"La importación está en pausa.",code:"import_paused"},503);
  const mailboxId=new URL(request.url).searchParams.get("mailboxId")||"";
  if(!isUuid(mailboxId))return json({error:"Selecciona un buzón válido."},400);
  const mailbox=await requireMailboxRole(env,principal,mailboxId,["owner"]);
  if(request.headers.get("content-type")?.split(";")[0].trim().toLowerCase()!=="message/rfc822")
    return json({error:"Selecciona un archivo EML."},415);
  const declared=request.headers.get("content-length");
  if(declared!==null&&(!/^\d+$/.test(declared)||Number(declared)>MAX))return json({error:"Máximo 2 MiB por archivo."},413);
  if(!await reserve(env,"user:"+principal.user.id,USER_LIMIT)||!await reserve(env,"global",GLOBAL_LIMIT))
    return json({error:"Límite diario de importación alcanzado."},429);
  const raw=await bounded(request.body);
  if(!raw)return json({error:"Archivo vacío o superior a 2 MiB."},413);
  const digest=Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",raw)),b=>b.toString(16).padStart(2,"0")).join("");
  const dedupe="import-sha256:"+digest;
  const find=()=>env.WEBMAIL_DB.prepare("SELECT id,source_key FROM messages WHERE mailbox_id=? AND direction='inbound' AND message_id=?").bind(mailbox.id,dedupe).first<{id:string;source_key:string|null}>();
  const existing=await find();
  if(existing)return existing.source_key?.startsWith("raw/import/")?json({ok:true,duplicate:true,id:existing.id}):json({error:"Identificador en conflicto."},409);
  const used=await env.WEBMAIL_DB.prepare("SELECT COALESCE(SUM(raw_size),0) AS used FROM messages WHERE source_key LIKE 'raw/import/%'").first<{used:number}>();
  if(!used||used.used+raw.byteLength>TOTAL_IMPORT_LIMIT)return json({error:"Límite de almacenamiento de importación alcanzado."},409);
  if(await individualOverQuota(env,mailbox.id,raw.byteLength))return json({error:"El buzón no tiene espacio suficiente."},409);
  const preview=new TextDecoder().decode(raw.slice(0,Math.min(raw.byteLength,65536)));
  const headerEnd=preview.search(/\r?\n\r?\n/);
  if(headerEnd<1||!/^From:/im.test(preview.slice(0,headerEnd)))
    return json({error:"El archivo no contiene un mensaje EML válido."},400);
  let parsed:Awaited<ReturnType<PostalMime["parse"]>>;
  try{parsed=await new PostalMime({maxNestingDepth:12,maxHeadersSize:65536}).parse(raw);}catch{return json({error:"No se pudo interpretar el archivo EML."},400);}
  const sender=normalizeAddress(parsed.from?.address||"");
  if(!isValidAddress(sender)||/[,;\p{Cc}\p{Cf}]/u.test(sender))return json({error:"El EML no contiene un remitente válido."},400);
  if((parsed.attachments||[]).length>16)return json({error:"Máximo 16 adjuntos."},413);
  const id=crypto.randomUUID(),now=new Date().toISOString(),date=now.slice(0,10);
  const sourceKey=`raw/import/${date}/${id}.eml`,bodyKey=`bodies/import/${date}/${id}.json`;
  const text=truncateUtf8(parsed.text||(parsed.html?textFromHtml(parsed.html):""),MAX);
  const html=truncateUtf8(parsed.html||"",MAX);
  const originalDate=parsed.date?new Date(parsed.date):null;
  const body:StoredBody={text:text.text,html:html.text,hasHtml:!!parsed.html,truncated:text.truncated||html.truncated,
    importedDate:originalDate&&Number.isFinite(originalDate.getTime())?originalDate.toISOString():null};
  const to=(parsed.to||[]).map(a=>normalizeAddress(a.address||"")).filter(isValidAddress).slice(0,50);
  const cc=(parsed.cc||[]).map(a=>normalizeAddress(a.address||"")).filter(isValidAddress).slice(0,50);
  if((parsed.attachments||[]).some(a=>typeof a.content==="string"))return json({error:"Adjunto no admitido."},415);
  const attachments=(parsed.attachments||[]).map(a=>{
    const aid=crypto.randomUUID(),name=safeFilename(a.filename||"attachment.bin");
    const content=a.content instanceof ArrayBuffer?new Uint8Array(a.content):new Uint8Array(a.content as Uint8Array);
    return {id:aid,name,mime:safeMimeType(a.mimeType||"application/octet-stream"),content,
      key:`attachments/${id}/${aid}-${name}`,cid:a.contentId?.slice(0,998)||null,disposition:a.disposition==="inline"?"inline":"attachment"};
  });
  if(attachments.reduce((n,a)=>n+a.content.byteLength,0)>MAX)return json({error:"Los adjuntos superan 2 MiB."},413);
  const storedBody=JSON.stringify(body);
  // Bound expansion from transfer encoding, HTML-to-text conversion and JSON escaping.
  if(new TextEncoder().encode(storedBody).byteLength>MAX*2)return json({error:"El texto procesado supera 4 MiB."},413);
  const keys=[sourceKey,bodyKey,...attachments.map(a=>a.key)];
  try{
    await env.MAIL_STORE.put(sourceKey,raw,{httpMetadata:{contentType:"message/rfc822"}});
    await env.MAIL_STORE.put(bodyKey,storedBody,{httpMetadata:{contentType:"application/json; charset=utf-8"}});
    for(const a of attachments)await env.MAIL_STORE.put(a.key,a.content,{httpMetadata:{contentType:a.mime}});
    const stmts=[env.WEBMAIL_DB.prepare(`INSERT INTO messages
       (id,mailbox_id,mailbox,direction,sender,envelope_sender,to_json,cc_json,bcc_json,subject,
        snippet,body_key,source_key,message_id,received_at,raw_size,recipient_count,attachment_count,
        is_read,is_archived,delivery_status,body_truncated)
       VALUES(?,?,?,'inbound',?,'imported@invalid',?,?,'[]',?,?,?,?,?,?,?,?,?,1,1,'received',?)`)
      .bind(id,mailbox.id,mailbox.address,sender,JSON.stringify(to),JSON.stringify(cc),
        (parsed.subject||"").trim().slice(0,998),makeSnippet(text.text),bodyKey,sourceKey,dedupe,now,raw.byteLength,to.length+cc.length,attachments.length,body.truncated?1:0)];
    for(const a of attachments)stmts.push(env.WEBMAIL_DB.prepare(`INSERT INTO attachments
        (id,message_id,filename,mime_type,byte_size,object_key,content_id,disposition) VALUES(?,?,?,?,?,?,?,?)`)
      .bind(a.id,id,a.name,a.mime,a.content.byteLength,a.key,a.cid,a.disposition));
    // The session's ownership and active routing must still hold at commit.
    stmts.push(env.WEBMAIL_DB.prepare(`UPDATE messages SET mailbox=NULL WHERE id=? AND NOT EXISTS(
      SELECT 1 FROM mailbox_members mm JOIN mailboxes m ON m.id=mm.mailbox_id
      JOIN users u ON u.id=mm.user_id JOIN mailbox_provisioning p ON p.mailbox_id=m.id
      WHERE mm.user_id=? AND mm.mailbox_id=? AND mm.role='owner' AND u.status='active'
        AND m.status='active' AND m.deleted_at IS NULL AND m.address=?
        AND p.provider='cloudflare_email_routing' AND p.status='active')`)
      .bind(id,principal.user.id,mailbox.id,mailbox.address));
    stmts.push(enforceIndividualQuota(env,id,[mailbox.id]));
    stmts.push(env.WEBMAIL_DB.prepare(`UPDATE messages SET raw_size=NULL WHERE id=?
      AND (SELECT SUM(raw_size) FROM messages WHERE source_key LIKE 'raw/import/%')>?`).bind(id,TOTAL_IMPORT_LIMIT));
    await env.WEBMAIL_DB.batch(stmts);
  }catch(error){
    // If lookup fails, leave staged objects rather than delete a possible committed message.
    const committed=await find();
    if(committed?.id===id)return json({ok:true,id},201);
    for(const key of keys)await env.MAIL_STORE.delete(key).catch(()=>console.error("import_cleanup_failed"));
    if(committed?.source_key?.startsWith("raw/import/"))return json({ok:true,duplicate:true,id:committed.id});
    if(quotaRejected(error))return json({error:"Límite de almacenamiento del buzón o de importación alcanzado."},409);
    if(error instanceof Error&&error.message.includes("NOT NULL constraint failed: messages.mailbox"))
      return json({error:"Cambió el permiso del buzón."},409);
    throw error;
  }
  return json({ok:true,id},201);
}
