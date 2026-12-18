import { INDIVIDUAL_LIMIT } from "./individual-quota";
import { checkQuarantinedAttachment } from "./mail-quarantine";
import { attachmentScanEnabled, MAX_SCANNABLE_ATTACHMENT_BYTES, scannerUnavailable } from "./mail-engine";
import { blockedAttachment, checkedDownload, metadataBlock } from "./attachment-policy";
import { inlineImage } from "./inline-images";
import type { AttachmentRow, MessageListRow, MessageRow, StoredBody } from "./types";
import type { Principal } from "./types";
import { requireMailboxRole } from "./authorization";
import {
  HttpError,
  isUuid,
  json,
  messageDto,
  parseLimit,
  safeFilename
} from "./utils";

type Folder = "inbox" | "sent" | "trash" | "spam" | "archive" | "starred";

interface CountsRow {
  inbox: number;
  sent: number;
  trash: number;
  spam: number;
  archive: number;
  starred: number;
  unread: number;
}

function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, "\\$&");
}

function encodeCursor(row: Pick<MessageListRow, "received_at" | "id">): string {
  return btoa(`${row.received_at}|${row.id}`)
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/g, "");
}

function decodeCursor(value: string): { receivedAt: string; id: string } | null {
  try {
    const normalized = value.replace(/-/g, "+").replace(/_/g, "/");
    const padded = normalized.padEnd(Math.ceil(normalized.length / 4) * 4, "=");
    const [receivedAt, id, ...rest] = atob(padded).split("|");
    const parsedDate = new Date(receivedAt);
    if (rest.length || Number.isNaN(parsedDate.getTime()) || !isUuid(id)) return null;
    return { receivedAt: parsedDate.toISOString(), id };
  } catch {
    return null;
  }
}

export async function listMessages(
  request: Request,
  env: Env,
  principal: Principal
): Promise<Response> {
  const url = new URL(request.url);
  const requestedMailbox = url.searchParams.get("mailboxId") || url.searchParams.get("mailbox") ||
    principal.mailboxes.find((item) => item.status === "active")?.id || "";
  const mailbox = await requireMailboxRole(
    env,
    principal,
    requestedMailbox,
    ["owner", "member", "readonly"]
  );

  const folder = (url.searchParams.get("folder") || "inbox") as Folder;
  if (!["inbox", "sent", "trash", "spam", "archive", "starred"].includes(folder)) {
    return json({ error: "Invalid folder" }, 400);
  }

  const limit = parseLimit(url.searchParams.get("limit"));
  const before = url.searchParams.get("before");
  const search = (url.searchParams.get("q") || "").trim().slice(0, 100);
  const conditions = ["mailbox_id = ?"];
  const bindings: unknown[] = [mailbox.id];

  if (folder === "trash") {
    conditions.push("is_deleted = 1");
  } else if (folder === "archive" || folder === "starred") {
    conditions.push("is_deleted=0","is_spam=0",folder==="archive" ? "is_archived=1" : "is_starred=1");
  } else {
    conditions.push("is_deleted = 0", "is_spam = ?", "direction = ?");
    if (folder !== "spam") conditions.push("is_archived=0");
    bindings.push(folder === "spam" ? 1 : 0, folder === "sent" ? "outbound" : "inbound");
  }

  // Only fixed operators contribute SQL. Treat % and _ in user terms literally.
  const freeText:string[]=[];
  for (const part of search.match(/(?:de:|asunto:|para:)?"[^"]*"|\S+/gi) || []) {
    const key=part.toLowerCase();
    if (key==="con:adjuntos") conditions.push("attachment_count>0");
    else if (key==="es:no-leido" || key==="es:no-leído") conditions.push("is_read=0");
    else if (key==="es:destacado") conditions.push("is_starred=1");
    else if (key==="es:leido" || key==="es:leído") conditions.push("is_read=1");
    else if (key==="es:importado") conditions.push("source_key LIKE 'raw/import/%'");
    else if (/^(desde|antes):/.test(key)) {
      const day = key.slice(6);
      const date = new Date(day + "T00:00:00.000Z");
      if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || !Number.isFinite(date.getTime()) ||
          date.toISOString().slice(0,10)!==day) return json({error:"Usa una fecha válida en formato AAAA-MM-DD."},400);
      conditions.push(key.startsWith("desde:") ? "received_at >= ?" : "received_at < ?");
      bindings.push(date.toISOString());
    } else if (key.startsWith("para:")) {
      const value = part.slice(5).replace(/^"(.*)"$/,"$1");
      if (!value) continue;
      // Never disclose Bcc membership through matching or result counts.
      conditions.push("(to_json LIKE ? ESCAPE '\\' OR cc_json LIKE ? ESCAPE '\\')");
      const pattern = `%${escapeLike(value)}%`;
      bindings.push(pattern,pattern);
    } else if (/^(de|asunto):.+/i.test(part)) {
      const value=part.slice(part.indexOf(":")+1).replace(/^"(.*)"$/,"$1");
      if (!value) continue;
      conditions.push(key.startsWith("de:") ? "sender LIKE ? ESCAPE '\\'" : "subject LIKE ? ESCAPE '\\'");
      bindings.push(`%${escapeLike(value)}%`);
    } else freeText.push(part);
  }
  if (freeText.length) {
    conditions.push("(subject LIKE ? ESCAPE '\\' OR sender LIKE ? ESCAPE '\\' OR snippet LIKE ? ESCAPE '\\')");
    const pattern = `%${escapeLike(freeText.join(" "))}%`;
    bindings.push(pattern, pattern, pattern);
  }

  const countConditions = [...conditions];
  const countBindings = [...bindings];

  if (before) {
    const cursor = decodeCursor(before);
    if (!cursor) return json({ error: "Invalid cursor" }, 400);
    conditions.push("(received_at < ? OR (received_at = ? AND id < ?))");
    bindings.push(cursor.receivedAt, cursor.receivedAt, cursor.id);
  }

  bindings.push(limit + 1);

  const result = await env.WEBMAIL_DB.prepare(
    `SELECT id, mailbox_id, mailbox, direction, sender, reply_to, to_json, cc_json, bcc_json,
            subject, snippet, source_key, message_id, client_request_id, received_at,
            raw_size, recipient_count, attachment_count, is_read, is_deleted, is_spam, is_archived, is_starred,
            deleted_at, delivery_status, delivery_error, body_truncated
     FROM messages
     WHERE ${conditions.join(" AND ")}
     ORDER BY received_at DESC, id DESC
     LIMIT ?`
  ).bind(...bindings).all<MessageListRow>();

  const rows = result.results ?? [];
  const hasMore = rows.length > limit;
  const page = hasMore ? rows.slice(0, limit) : rows;
  const total = await env.WEBMAIL_DB.prepare(
    `SELECT COUNT(*) AS total FROM messages WHERE ${countConditions.join(" AND ")}`
  ).bind(...countBindings).first<{ total: number }>();
  const stats = await env.WEBMAIL_DB.prepare(
    `SELECT
       COALESCE(SUM(raw_size),0) AS usedBytes,
       EXISTS(SELECT 1 FROM tenant_signups WHERE mailbox_id=? AND verified_contact_hash LIKE 'native:%') AS individual,
       COALESCE(SUM(CASE WHEN direction = 'inbound' AND is_deleted = 0 AND is_spam = 0 AND is_archived=0 THEN 1 ELSE 0 END), 0) AS inbox,
       COALESCE(SUM(CASE WHEN direction = 'outbound' AND is_deleted = 0 AND is_spam = 0 AND is_archived=0 THEN 1 ELSE 0 END), 0) AS sent,
       COALESCE(SUM(CASE WHEN direction = 'inbound' AND is_deleted = 0 AND is_spam = 1 THEN 1 ELSE 0 END), 0) AS spam,
       COALESCE(SUM(CASE WHEN is_deleted=0 AND is_spam=0 AND is_archived=1 THEN 1 ELSE 0 END),0) AS archive,
       COALESCE(SUM(CASE WHEN is_deleted=0 AND is_spam=0 AND is_starred=1 THEN 1 ELSE 0 END),0) AS starred,
       COALESCE(SUM(CASE WHEN is_deleted = 1 THEN 1 ELSE 0 END), 0) AS trash,
       COALESCE(SUM(CASE WHEN direction = 'inbound' AND is_deleted = 0 AND is_spam = 0 AND is_archived=0 AND is_read = 0 THEN 1 ELSE 0 END), 0) AS unread
     FROM messages WHERE mailbox_id = ?`
  ).bind(mailbox.id,mailbox.id).first<CountsRow & {usedBytes:number;individual:number}>();
  const {usedBytes,individual,...counts} = stats!;

  return json({
    mailbox: mailbox.address,
    mailboxId: mailbox.id,
    folder,
    query: search,
    messages: page.map(messageDto),
    totalCount: total?.total ?? 0,
    counts,
    storage: {usedBytes,limitBytes:individual ? INDIVIDUAL_LIMIT : null},
    nextCursor: hasMore && page.length ? encodeCursor(page[page.length - 1]) : null
  });
}

export async function getMessage(
  id: string,
  env: Env,
  principal: Principal
): Promise<Response> {
  const row = await env.WEBMAIL_DB.prepare(
    "SELECT * FROM messages WHERE id = ?"
  ).bind(id).first<MessageRow>();

  if (!row || !row.mailbox_id) return json({ error: "Not found" }, 404);
  await requireMailboxRole(
    env,
    principal,
    row.mailbox_id,
    ["owner", "member", "readonly"]
  );

  const bodyObject = await env.MAIL_STORE.get(row.body_key);
  let bodyUnavailable = true;
  let body: StoredBody = {
    text: "El cuerpo de este mensaje no está disponible.",
    hasHtml: false,
    truncated: row.body_truncated === 1
  };
  if (bodyObject) {
    try {
      body = JSON.parse(await bodyObject.text()) as StoredBody;
      bodyUnavailable = false;
    } catch {
      console.error("message_body_invalid");
    }
  }

  // Headers suggest relationships only. Never load a related body or change its read state here.
  let related: {id:string; subject:string; at:string}[] = [];
  if (!row.is_deleted && !row.is_spam && row.source_key?.startsWith("raw/inbound/") &&
      Array.isArray(body.parents) && body.parents.length > 0 && body.parents.length <= 8 &&
      body.parents.every(id => typeof id==="string" && id.length<=256)) {
    const slots = body.parents.map(()=>"?").join(",");
    const parents = await env.WEBMAIL_DB.prepare(
      `SELECT id,subject,received_at AS at FROM messages WHERE mailbox=? AND mailbox_id=? AND id<>?
       AND direction='inbound' AND is_deleted=0 AND is_spam=0 AND source_key LIKE 'raw/inbound/%'
       AND message_id IN (${slots}) ORDER BY received_at DESC, id DESC LIMIT 8`
    ).bind(row.mailbox,row.mailbox_id,row.id,...body.parents).all<{id:string;subject:string;at:string}>();
    related = parents.results;
  }

  const attachments = await env.WEBMAIL_DB.prepare(
    `SELECT id, message_id, filename, mime_type, byte_size, content_id, disposition
     FROM attachments WHERE message_id = ? ORDER BY filename`
  ).bind(id).all<AttachmentRow>();

  return json({
    ...messageDto(row),
    bodyUnavailable,
    related,
    importedDate:row.source_key?.startsWith("raw/import/")&&typeof body.importedDate==="string"?body.importedDate:null,
    text: typeof body.text === "string" ? body.text : "",
    html: typeof body.html === "string" ? body.html : "",
    hasHtml: body.hasHtml === true,
    hasHtmlAlternative: body.hasHtml === true,
    bodyTruncated: body.truncated === true,
    attachments: (attachments.results ?? []).map((attachment) => ({
      id: attachment.id,
      filename: attachment.filename,
      mimeType: attachment.mime_type,
      byteSize: attachment.byte_size,
      contentId: attachment.content_id,
      blockedReason: metadataBlock(attachment.filename, attachment.mime_type),
      disposition: attachment.disposition
    }))
  });
}

// All selected IDs must belong to the same authorized mailbox; no partial cross-mailbox changes.
export async function bulkUpdateMessages(request: Request, env: Env, principal: Principal): Promise<Response> {
  let body: { mailboxId?: unknown; ids?: unknown; action?: unknown };
  try { body = await request.json(); } catch { throw new HttpError(400, "JSON inválido"); }
  if (!body || typeof body.mailboxId !== "string" || !isUuid(body.mailboxId) ||
      !Array.isArray(body.ids) || body.ids.length < 1 || body.ids.length > 500 ||
      !body.ids.every(id => typeof id === "string" && isUuid(id))) {
    throw new HttpError(400, "Selecciona entre 1 y 500 mensajes válidos", "invalid_selection");
  }
  const ids = [...new Set<string>(body.ids)];
  const mailbox = await requireMailboxRole(env, principal, body.mailboxId, ["owner", "member"]);
  const actions: Record<string, {sql:string; args:unknown[]; condition:string}> = {
    archive: {sql:"is_archived=1",args:[],condition:"is_deleted=0 AND is_spam=0"},
    unarchive: {sql:"is_archived=0",args:[],condition:"is_deleted=0 AND is_spam=0"},
    star: {sql:"is_starred=1",args:[],condition:"is_deleted=0 AND is_spam=0"},
    unstar: {sql:"is_starred=0",args:[],condition:"is_deleted=0 AND is_spam=0"},
    read: {sql:"is_read=1",args:[],condition:"1=1"},
    unread: {sql:"is_read=0",args:[],condition:"1=1"},
    trash: {sql:"is_deleted=1, deleted_at=COALESCE(deleted_at,?)",args:[new Date().toISOString()],condition:"is_deleted=0"},
    restore: {sql:"is_deleted=0, deleted_at=NULL",args:[],condition:"is_deleted=1"},
    spam: {sql:"is_spam=1",args:[],condition:"direction='inbound' AND is_deleted=0 AND is_spam=0"},
    notspam: {sql:"is_spam=0",args:[],condition:"direction='inbound' AND is_deleted=0 AND is_spam=1"}
  };
  if (typeof body.action !== "string" || !Object.hasOwn(actions, body.action)) throw new HttpError(400, "Acción inválida");
  const {sql,args,condition} = actions[body.action];
  const encoded = JSON.stringify(ids);
  // One statement validates the entire selection and current membership at write time.
  const result = await env.WEBMAIL_DB.prepare(`UPDATE messages SET ${sql}
    WHERE mailbox_id=? AND id IN (SELECT value FROM json_each(?)) AND (${condition})
    AND (SELECT count(*) FROM messages WHERE mailbox_id=? AND id IN (SELECT value FROM json_each(?)) AND (${condition}))=?
    AND EXISTS (SELECT 1 FROM mailbox_members mm JOIN users u ON u.id=mm.user_id
      JOIN mailboxes m ON m.id=mm.mailbox_id JOIN mailbox_provisioning p ON p.mailbox_id=m.id
      WHERE mm.mailbox_id=messages.mailbox_id AND mm.user_id=? AND mm.role IN ('owner','member')
      AND u.status='active' AND m.status='active' AND m.deleted_at IS NULL
      AND p.provider='cloudflare_email_routing' AND p.status='active')`)
    .bind(...args,mailbox.id,encoded,mailbox.id,encoded,ids.length,principal.user.id).run();
  if (result.meta.changes !== ids.length) throw new HttpError(409, "La selección cambió o contiene mensajes no disponibles. Actualiza la lista.", "selection_conflict");
  return json({ok:true, updated:result.meta.changes});
}

export async function updateMessage(
  request: Request,
  id: string,
  env: Env,
  principal: Principal
): Promise<Response> {
  const row = await env.WEBMAIL_DB.prepare(
    "SELECT mailbox_id, mailbox FROM messages WHERE id = ?"
  ).bind(id).first<{ mailbox_id: string | null; mailbox: string }>();

  if (!row || !row.mailbox_id) return json({ error: "Not found" }, 404);
  await requireMailboxRole(env, principal, row.mailbox_id, ["owner", "member"]);

  let body: { isRead?: unknown; isDeleted?: unknown };
  try {
    body = await request.json();
  } catch {
    throw new HttpError(400, "Invalid JSON body");
  }

  const assignments: string[] = [];
  const bindings: unknown[] = [];
  if (body.isRead !== undefined) {
    if (typeof body.isRead !== "boolean") return json({ error: "isRead must be boolean" }, 400);
    assignments.push("is_read = ?");
    bindings.push(body.isRead ? 1 : 0);
  }
  if (body.isDeleted !== undefined) {
    if (typeof body.isDeleted !== "boolean") return json({ error: "isDeleted must be boolean" }, 400);
    assignments.push("is_deleted = ?", "deleted_at = ?");
    bindings.push(body.isDeleted ? 1 : 0, body.isDeleted ? new Date().toISOString() : null);
  }
  if (!assignments.length) return json({ error: "No supported changes supplied" }, 400);

  bindings.push(id);
  await env.WEBMAIL_DB.prepare(
    `UPDATE messages SET ${assignments.join(", ")} WHERE id = ?`
  ).bind(...bindings).run();

  return json({ ok: true });
}

export async function deleteMessage(
  id: string,
  env: Env,
  principal: Principal
): Promise<Response> {
  const row = await env.WEBMAIL_DB.prepare(
    "SELECT mailbox_id, mailbox FROM messages WHERE id = ?"
  ).bind(id).first<{ mailbox_id: string | null; mailbox: string }>();

  if (!row || !row.mailbox_id) return json({ error: "Not found" }, 404);
  await requireMailboxRole(env, principal, row.mailbox_id, ["owner", "member"]);

  await env.WEBMAIL_DB.prepare(
    "UPDATE messages SET is_deleted = 1, deleted_at = ? WHERE id = ?"
  ).bind(new Date().toISOString(), id).run();

  return json({ ok: true });
}

export async function getAttachment(
  id: string,
  env: Env,
  principal: Principal,
  inlineMessageId?: string
): Promise<Response> {
  const attachment = await env.WEBMAIL_DB.prepare(
    `SELECT a.*, m.mailbox_id, m.mailbox
     FROM attachments a
     JOIN messages m ON m.id = a.message_id
     WHERE a.id = ?`
  ).bind(id).first<AttachmentRow & { mailbox_id: string | null; mailbox: string }>();

  if (!attachment?.mailbox_id || (inlineMessageId !== undefined && attachment.message_id !== inlineMessageId)) {
    return json({ error: "Not found" }, 404);
  }
  await requireMailboxRole(
    env,
    principal,
    attachment.mailbox_id,
    ["owner", "member", "readonly"]
  );

  const reason = metadataBlock(attachment.filename, attachment.mime_type);
  if (reason) return blockedAttachment(reason);
  if (attachment.byte_size < 0 || attachment.byte_size > 20 * 1024 * 1024) {
    return blockedAttachment("El archivo excede el límite de descarga.");
  }
  const scan = attachmentScanEnabled(env);
  if (scan && (attachment.byte_size <= 0 || attachment.byte_size > MAX_SCANNABLE_ATTACHMENT_BYTES)) return scannerUnavailable();
  if (inlineMessageId !== undefined) return inlineImage(attachment, env.MAIL_STORE,
    scan ? bytes=>checkQuarantinedAttachment(env,attachment.id,bytes) : undefined);

  const object = await env.MAIL_STORE.get(attachment.object_key);
  if (!object) return json({ error: "Attachment object not found" }, 404);

  if (object.size !== attachment.byte_size) {
    await object.body.cancel();
    return blockedAttachment("El tamaño guardado no coincide con el archivo.");
  }
  const filename = safeFilename(attachment.filename);
  const asciiFilename = filename.replace(/[^\x20-\x7e]/g, "_");
  const encodedFilename = encodeURIComponent(filename).replace(
    /['()*]/g,
    (character) => `%${character.charCodeAt(0).toString(16).toUpperCase()}`
  );
  const headers = new Headers();
  headers.set("content-type", "application/octet-stream");
  headers.set(
    "content-disposition",
    `attachment; filename="${asciiFilename}"; filename*=UTF-8''${encodedFilename}`
  );
  headers.set("cache-control", "private, no-store");
  headers.set("cross-origin-resource-policy", "same-origin");
  headers.set("x-content-type-options", "nosniff");

  if (scan) {
    const bytes=await object.arrayBuffer();
    if (bytes.byteLength !== attachment.byte_size) return scannerUnavailable();
    const denied=await checkQuarantinedAttachment(env,attachment.id,bytes);
    if (denied) return denied;
    // Serve exactly the checked bytes; never re-fetch the R2 object.
    const stream=new Response(bytes).body!;
    return checkedDownload({body:stream,size:bytes.byteLength},filename,attachment.mime_type,headers);
  }
  return checkedDownload(object, filename, attachment.mime_type, headers);
}
