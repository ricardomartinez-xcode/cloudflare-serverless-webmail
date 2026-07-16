import type { AttachmentRow, MessageListRow, MessageRow, StoredBody } from "./types";
import {
  canAccessMailbox,
  canonicalMailbox,
  HttpError,
  isUuid,
  json,
  messageDto,
  parseLimit,
  safeFilename
} from "./utils";

type Folder = "inbox" | "sent" | "trash";

interface CountsRow {
  inbox: number;
  sent: number;
  trash: number;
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
  user: string
): Promise<Response> {
  const url = new URL(request.url);
  const mailbox = canonicalMailbox(url.searchParams.get("mailbox") || user);
  if (!canAccessMailbox(user, mailbox, env)) return json({ error: "Forbidden" }, 403);

  const folder = (url.searchParams.get("folder") || "inbox") as Folder;
  if (!["inbox", "sent", "trash"].includes(folder)) {
    return json({ error: "Invalid folder" }, 400);
  }

  const limit = parseLimit(url.searchParams.get("limit"));
  const before = url.searchParams.get("before");
  const search = (url.searchParams.get("q") || "").trim().slice(0, 100);
  const conditions = ["mailbox = ?"];
  const bindings: unknown[] = [mailbox];

  if (folder === "trash") {
    conditions.push("is_deleted = 1");
  } else {
    conditions.push("is_deleted = 0", "direction = ?");
    bindings.push(folder === "inbox" ? "inbound" : "outbound");
  }

  if (search) {
    conditions.push("(subject LIKE ? ESCAPE '\\' OR sender LIKE ? ESCAPE '\\' OR snippet LIKE ? ESCAPE '\\')");
    const pattern = `%${escapeLike(search)}%`;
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
    `SELECT id, mailbox, direction, sender, reply_to, to_json, cc_json, bcc_json,
            subject, snippet, message_id, client_request_id, received_at,
            raw_size, recipient_count, attachment_count, is_read, is_deleted,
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
  const counts = await env.WEBMAIL_DB.prepare(
    `SELECT
       COALESCE(SUM(CASE WHEN direction = 'inbound' AND is_deleted = 0 THEN 1 ELSE 0 END), 0) AS inbox,
       COALESCE(SUM(CASE WHEN direction = 'outbound' AND is_deleted = 0 THEN 1 ELSE 0 END), 0) AS sent,
       COALESCE(SUM(CASE WHEN is_deleted = 1 THEN 1 ELSE 0 END), 0) AS trash,
       COALESCE(SUM(CASE WHEN direction = 'inbound' AND is_deleted = 0 AND is_read = 0 THEN 1 ELSE 0 END), 0) AS unread
     FROM messages WHERE mailbox = ?`
  ).bind(mailbox).first<CountsRow>();

  return json({
    mailbox,
    folder,
    query: search,
    messages: page.map(messageDto),
    totalCount: total?.total ?? 0,
    counts: counts ?? { inbox: 0, sent: 0, trash: 0, unread: 0 },
    nextCursor: hasMore && page.length ? encodeCursor(page[page.length - 1]) : null
  });
}

export async function getMessage(
  id: string,
  env: Env,
  user: string
): Promise<Response> {
  const row = await env.WEBMAIL_DB.prepare(
    "SELECT * FROM messages WHERE id = ?"
  ).bind(id).first<MessageRow>();

  if (!row) return json({ error: "Not found" }, 404);
  if (!canAccessMailbox(user, row.mailbox, env)) return json({ error: "Forbidden" }, 403);

  if (row.is_read === 0) {
    await env.WEBMAIL_DB.prepare(
      "UPDATE messages SET is_read = 1 WHERE id = ?"
    ).bind(id).run();
  }

  const bodyObject = await env.MAIL_STORE.get(row.body_key);
  let body: StoredBody = {
    text: "El cuerpo de este mensaje no está disponible.",
    hasHtml: false,
    truncated: row.body_truncated === 1
  };
  if (bodyObject) {
    try {
      body = JSON.parse(await bodyObject.text()) as StoredBody;
    } catch {
      console.error("message_body_invalid", { messageId: id });
    }
  }

  const attachments = await env.WEBMAIL_DB.prepare(
    `SELECT id, message_id, filename, mime_type, byte_size, content_id, disposition
     FROM attachments WHERE message_id = ? ORDER BY filename`
  ).bind(id).all<AttachmentRow>();

  return json({
    ...messageDto({ ...row, is_read: 1 }),
    text: typeof body.text === "string" ? body.text : "",
    hasHtml: body.hasHtml === true,
    hasHtmlAlternative: body.hasHtml === true,
    bodyTruncated: body.truncated === true,
    attachments: (attachments.results ?? []).map((attachment) => ({
      id: attachment.id,
      filename: attachment.filename,
      mimeType: attachment.mime_type,
      byteSize: attachment.byte_size,
      contentId: attachment.content_id,
      disposition: attachment.disposition
    }))
  });
}

export async function updateMessage(
  request: Request,
  id: string,
  env: Env,
  user: string
): Promise<Response> {
  const row = await env.WEBMAIL_DB.prepare(
    "SELECT mailbox FROM messages WHERE id = ?"
  ).bind(id).first<{ mailbox: string }>();

  if (!row) return json({ error: "Not found" }, 404);
  if (!canAccessMailbox(user, row.mailbox, env)) return json({ error: "Forbidden" }, 403);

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
  user: string
): Promise<Response> {
  const row = await env.WEBMAIL_DB.prepare(
    "SELECT mailbox FROM messages WHERE id = ?"
  ).bind(id).first<{ mailbox: string }>();

  if (!row) return json({ error: "Not found" }, 404);
  if (!canAccessMailbox(user, row.mailbox, env)) return json({ error: "Forbidden" }, 403);

  await env.WEBMAIL_DB.prepare(
    "UPDATE messages SET is_deleted = 1, deleted_at = ? WHERE id = ?"
  ).bind(new Date().toISOString(), id).run();

  return json({ ok: true });
}

export async function getAttachment(
  id: string,
  env: Env,
  user: string
): Promise<Response> {
  const attachment = await env.WEBMAIL_DB.prepare(
    `SELECT a.*, m.mailbox
     FROM attachments a
     JOIN messages m ON m.id = a.message_id
     WHERE a.id = ?`
  ).bind(id).first<AttachmentRow & { mailbox: string }>();

  if (!attachment) return json({ error: "Not found" }, 404);
  if (!canAccessMailbox(user, attachment.mailbox, env)) {
    return json({ error: "Forbidden" }, 403);
  }

  const object = await env.MAIL_STORE.get(attachment.object_key);
  if (!object) return json({ error: "Attachment object not found" }, 404);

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

  return new Response(object.body, { headers });
}
