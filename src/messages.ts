import type { AttachmentRow, Env, MessageRow } from "./types";
import {
  canAccessMailbox,
  canonicalMailbox,
  json,
  messageDto,
  parseLimit,
  safeFilename
} from "./utils";

export async function listMessages(
  request: Request,
  env: Env,
  user: string
): Promise<Response> {
  const url = new URL(request.url);
  const mailbox = canonicalMailbox(url.searchParams.get("mailbox") || user);
  if (!canAccessMailbox(user, mailbox, env)) return json({ error: "Forbidden" }, 403);

  const folder = url.searchParams.get("folder") || "inbox";
  if (!["inbox", "sent", "all"].includes(folder)) {
    return json({ error: "Invalid folder" }, 400);
  }

  const limit = parseLimit(url.searchParams.get("limit"));
  const before = url.searchParams.get("before");
  const direction =
    folder === "inbox" ? "inbound" :
    folder === "sent" ? "outbound" :
    null;

  const conditions = ["mailbox = ?", "is_deleted = 0"];
  const bindings: unknown[] = [mailbox];

  if (direction) {
    conditions.push("direction = ?");
    bindings.push(direction);
  }

  if (before) {
    conditions.push("received_at < ?");
    bindings.push(before);
  }

  bindings.push(limit);

  const result = await env.WEBMAIL_DB.prepare(
    `SELECT * FROM messages
     WHERE ${conditions.join(" AND ")}
     ORDER BY received_at DESC
     LIMIT ?`
  ).bind(...bindings).all<MessageRow>();

  return json({
    mailbox,
    folder,
    messages: (result.results ?? []).map(messageDto)
  });
}

export async function getMessage(
  id: string,
  env: Env,
  user: string
): Promise<Response> {
  const row = await env.WEBMAIL_DB.prepare(
    "SELECT * FROM messages WHERE id = ? AND is_deleted = 0"
  ).bind(id).first<MessageRow>();

  if (!row) return json({ error: "Not found" }, 404);
  if (!canAccessMailbox(user, row.mailbox, env)) return json({ error: "Forbidden" }, 403);

  await env.WEBMAIL_DB.prepare(
    "UPDATE messages SET is_read = 1 WHERE id = ?"
  ).bind(id).run();

  const attachments = await env.WEBMAIL_DB.prepare(
    `SELECT id, message_id, filename, mime_type, byte_size, content_id, disposition
     FROM attachments WHERE message_id = ? ORDER BY filename`
  ).bind(id).all<AttachmentRow>();

  return json({
    ...messageDto({ ...row, is_read: 1 }),
    attachments: attachments.results ?? []
  });
}

export async function updateMessage(
  request: Request,
  id: string,
  env: Env,
  user: string
): Promise<Response> {
  const row = await env.WEBMAIL_DB.prepare(
    "SELECT mailbox FROM messages WHERE id = ? AND is_deleted = 0"
  ).bind(id).first<{ mailbox: string }>();

  if (!row) return json({ error: "Not found" }, 404);
  if (!canAccessMailbox(user, row.mailbox, env)) return json({ error: "Forbidden" }, 403);

  const body = (await request.json()) as { isRead?: boolean };
  if (typeof body.isRead !== "boolean") {
    return json({ error: "isRead must be boolean" }, 400);
  }

  await env.WEBMAIL_DB.prepare(
    "UPDATE messages SET is_read = ? WHERE id = ?"
  ).bind(body.isRead ? 1 : 0, id).run();

  return json({ ok: true });
}

export async function deleteMessage(
  id: string,
  env: Env,
  user: string
): Promise<Response> {
  const row = await env.WEBMAIL_DB.prepare(
    "SELECT mailbox FROM messages WHERE id = ? AND is_deleted = 0"
  ).bind(id).first<{ mailbox: string }>();

  if (!row) return json({ error: "Not found" }, 404);
  if (!canAccessMailbox(user, row.mailbox, env)) return json({ error: "Forbidden" }, 403);

  await env.WEBMAIL_DB.prepare(
    "UPDATE messages SET is_deleted = 1 WHERE id = ?"
  ).bind(id).run();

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
     WHERE a.id = ? AND m.is_deleted = 0`
  ).bind(id).first<AttachmentRow & { mailbox: string }>();

  if (!attachment) return json({ error: "Not found" }, 404);
  if (!canAccessMailbox(user, attachment.mailbox, env)) {
    return json({ error: "Forbidden" }, 403);
  }

  const object = await env.MAIL_STORE.get(attachment.object_key);
  if (!object) return json({ error: "Attachment object not found" }, 404);

  const headers = new Headers();
  object.writeHttpMetadata(headers);
  headers.set("content-type", attachment.mime_type || "application/octet-stream");
  headers.set(
    "content-disposition",
    `attachment; filename="${safeFilename(attachment.filename)}"`
  );
  headers.set("cache-control", "private, no-store");
  headers.set("x-content-type-options", "nosniff");

  return new Response(object.body, { headers });
}
