import PostalMime from "postal-mime";
import type { Env, ParsedAttachment } from "./types";
import {
  canonicalMailbox,
  isValidAddress,
  normalizeAddress,
  safeFilename
} from "./utils";

export async function storeInboundMessage(
  message: ForwardableEmailMessage,
  env: Env
): Promise<void> {
  const maxBytes = Number(env.MAX_MESSAGE_BYTES || "26214400");
  if (Number.isFinite(maxBytes) && message.rawSize > maxBytes) {
    message.setReject("Message exceeds mailbox size limit");
    return;
  }

  const raw = await new Response(message.raw).arrayBuffer();
  const parsed = await new PostalMime().parse(raw);
  const id = crypto.randomUUID();
  const now = new Date().toISOString();
  const mailbox = canonicalMailbox(message.to);
  const sourceKey = `inbound/${now.slice(0, 10)}/${id}.eml`;
  const sender = normalizeAddress(parsed.from?.address || message.from);
  const to = [normalizeAddress(message.to)];
  const cc = (parsed.cc || [])
    .map((entry) => normalizeAddress(entry.address || ""))
    .filter(isValidAddress);

  await env.MAIL_STORE.put(sourceKey, raw, {
    httpMetadata: { contentType: "message/rfc822" }
  });

  await env.WEBMAIL_DB.prepare(
    `INSERT INTO messages
      (id, mailbox, direction, sender, to_json, cc_json, bcc_json, subject,
       text_body, html_body, source_key, message_id, received_at, is_read)
     VALUES (?, ?, 'inbound', ?, ?, ?, '[]', ?, ?, ?, ?, ?, ?, 0)`
  ).bind(
    id,
    mailbox,
    sender,
    JSON.stringify(to),
    JSON.stringify(cc),
    parsed.subject || "",
    parsed.text || "",
    parsed.html || null,
    sourceKey,
    message.headers.get("message-id"),
    now
  ).run();

  const attachments = (parsed.attachments || []) as ParsedAttachment[];
  for (const attachment of attachments) {
    if (!attachment.content) continue;

    const attachmentId = crypto.randomUUID();
    const filename = safeFilename(attachment.filename || "attachment.bin");
    const mimeType = attachment.mimeType || "application/octet-stream";
    const content =
      attachment.content instanceof ArrayBuffer
        ? attachment.content
        : attachment.content.buffer.slice(
            attachment.content.byteOffset,
            attachment.content.byteOffset + attachment.content.byteLength
          );
    const objectKey = `attachments/${id}/${attachmentId}-${filename}`;

    await env.MAIL_STORE.put(objectKey, content, {
      httpMetadata: { contentType: mimeType }
    });

    await env.WEBMAIL_DB.prepare(
      `INSERT INTO attachments
        (id, message_id, filename, mime_type, byte_size, object_key, content_id, disposition)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    ).bind(
      attachmentId,
      id,
      filename,
      mimeType,
      content.byteLength,
      objectKey,
      attachment.contentId || null,
      attachment.disposition || "attachment"
    ).run();
  }
}
