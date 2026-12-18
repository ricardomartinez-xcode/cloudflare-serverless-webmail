import { individualOverQuota, enforceIndividualQuota, quotaRejected } from "./individual-quota";
import PostalMime from "postal-mime";
import type { ParsedAttachment, StoredBody } from "./types";
import { resolveActiveRecipient } from "./authorization";
import {
  isDomainAddress,
  isValidAddress,
  makeSnippet,
  normalizeAddress,
  positiveInteger,
  safeFilename,
  safeMimeType,
  textFromHtml,
  truncateUtf8
} from "./utils";

interface PreparedAttachment {
  id: string;
  filename: string;
  mimeType: string;
  content: Uint8Array;
  objectKey: string;
  contentId: string | null;
  disposition: string;
}

interface InboundUsage {
  mailbox_hour: number;
  sender_hour: number;
  domain_hour: number;
  mailbox_day_bytes: number;
}

const INBOUND_MAILBOX_HOURLY_LIMIT = 100;
const INBOUND_SENDER_HOURLY_LIMIT = 25;
const INBOUND_DOMAIN_HOURLY_LIMIT = 500;
const INBOUND_MAILBOX_DAILY_BYTES_LIMIT = 256 * 1024 * 1024;

async function sha256Hex(value: ArrayBuffer): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", value);
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

async function cleanupObjects(env: Env, keys: string[]): Promise<void> {
  for (const key of keys) {
    try {
      await env.MAIL_STORE.delete(key);
    } catch (error) {
      console.error("r2_cleanup_failed");
    }
  }
}

export async function storeInboundMessage(
  message: ForwardableEmailMessage,
  env: Env
): Promise<void> {
  const maxMessageBytes = positiveInteger(env.MAX_MESSAGE_BYTES, 25 * 1024 * 1024);
  const maxBodyBytes = positiveInteger(env.MAX_BODY_BYTES, 2 * 1024 * 1024);
  const maxAttachmentBytes = positiveInteger(
    env.MAX_INBOUND_ATTACHMENT_BYTES,
    20 * 1024 * 1024
  );
  const maxAttachments = positiveInteger(env.MAX_INBOUND_ATTACHMENTS, 32);

  if (message.rawSize > maxMessageBytes) {
    message.setReject("Message exceeds mailbox size limit");
    return;
  }

  const recipient = normalizeAddress(message.to);
  if (!isValidAddress(recipient) || !isDomainAddress(recipient, env.MAIL_DOMAIN)) {
    message.setReject("Unknown mailbox domain");
    return;
  }

  const resolvedMailbox = await resolveActiveRecipient(env, recipient);
  if (!resolvedMailbox) {
    message.setReject("Unknown mailbox");
    return;
  }
  const mailbox = resolvedMailbox.address;

  const headerMessageId = message.headers.get("message-id")?.trim().slice(0, 998);
  if (headerMessageId) {
    const duplicate = await env.WEBMAIL_DB.prepare(
      "SELECT id FROM messages WHERE mailbox = ? AND direction = 'inbound' AND message_id = ?"
    ).bind(mailbox, headerMessageId).first<{ id: string }>();
    if (duplicate) {
      console.info("inbound_duplicate_ignored");
      return;
    }
  }

  const envelopeSender = normalizeAddress(message.from);
  const hourStart = new Date(Date.now() - 60 * 60 * 1000).toISOString();
  const dayStart = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
  const usage = await env.WEBMAIL_DB.prepare(
    `SELECT
       COALESCE(SUM(CASE WHEN mailbox = ? AND received_at >= ? THEN 1 ELSE 0 END), 0) AS mailbox_hour,
       COALESCE(SUM(CASE WHEN envelope_sender = ? AND received_at >= ? THEN 1 ELSE 0 END), 0) AS sender_hour,
       COALESCE(SUM(CASE WHEN received_at >= ? THEN 1 ELSE 0 END), 0) AS domain_hour,
       COALESCE(SUM(CASE WHEN mailbox = ? AND received_at >= ? THEN raw_size ELSE 0 END), 0) AS mailbox_day_bytes
     FROM messages
     WHERE direction = 'inbound' AND received_at >= ? AND (source_key IS NULL OR source_key NOT LIKE 'raw/import/%')`
  ).bind(
    mailbox,
    hourStart,
    envelopeSender,
    hourStart,
    hourStart,
    mailbox,
    dayStart,
    dayStart
  ).first<InboundUsage>();
  const overMessageQuota = (usage?.mailbox_hour ?? 0) >= INBOUND_MAILBOX_HOURLY_LIMIT;
  const overSenderQuota = (usage?.sender_hour ?? 0) >= INBOUND_SENDER_HOURLY_LIMIT;
  const overDomainQuota = (usage?.domain_hour ?? 0) >= INBOUND_DOMAIN_HOURLY_LIMIT;
  const overStorageQuota =
    (usage?.mailbox_day_bytes ?? 0) + message.rawSize > INBOUND_MAILBOX_DAILY_BYTES_LIMIT;
  if (overMessageQuota || overSenderQuota || overDomainQuota || overStorageQuota ||
      await individualOverQuota(env,resolvedMailbox.id,message.rawSize)) {
    message.setReject("Mailbox temporarily over quota");
    return;
  }

  const raw = await new Response(message.raw).arrayBuffer();
  if (raw.byteLength > maxMessageBytes) {
    message.setReject("Message exceeds mailbox size limit");
    return;
  }

  const dedupeId = headerMessageId || `sha256:${await sha256Hex(raw)}`;
  if (!headerMessageId) {
    const duplicate = await env.WEBMAIL_DB.prepare(
      "SELECT id FROM messages WHERE mailbox = ? AND direction = 'inbound' AND message_id = ?"
    ).bind(mailbox, dedupeId).first<{ id: string }>();
    if (duplicate) {
      console.info("inbound_duplicate_ignored");
      return;
    }
  }

  const parsed = await new PostalMime().parse(raw);

  const rawAttachments = (parsed.attachments || []) as ParsedAttachment[];
  if (rawAttachments.length > maxAttachments) {
    message.setReject("Message has too many attachments");
    return;
  }

  const id = crypto.randomUUID();
  const now = new Date().toISOString();
  const datePath = now.slice(0, 10);
  const sourceKey = `raw/inbound/${datePath}/${id}.eml`;
  const bodyKey = `bodies/inbound/${datePath}/${id}.json`;
  const preparedAttachments: PreparedAttachment[] = [];
  let attachmentBytes = 0;

  for (const attachment of rawAttachments) {
    if (!attachment.content) continue;
    const content = attachment.content instanceof ArrayBuffer
      ? new Uint8Array(attachment.content)
      : new Uint8Array(
          attachment.content.buffer,
          attachment.content.byteOffset,
          attachment.content.byteLength
        );
    attachmentBytes += content.byteLength;
    if (attachmentBytes > maxAttachmentBytes) {
      message.setReject("Attachments exceed mailbox size limit");
      return;
    }

    const attachmentId = crypto.randomUUID();
    const filename = safeFilename(attachment.filename || "attachment.bin");
    preparedAttachments.push({
      id: attachmentId,
      filename,
      mimeType: safeMimeType(attachment.mimeType || "application/octet-stream"),
      content,
      objectKey: `attachments/${id}/${attachmentId}-${filename}`,
      contentId: attachment.contentId?.slice(0, 998) || null,
      disposition: attachment.disposition === "inline" ? "inline" : "attachment"
    });
  }

  const originalText = parsed.text || (parsed.html ? textFromHtml(parsed.html) : "");
  const limitedBody = truncateUtf8(originalText, maxBodyBytes);
  const limitedHtml = parsed.html
    ? truncateUtf8(parsed.html, maxBodyBytes)
    : { text: "", truncated: false };
  const references = (parsed.references || "").slice(-4096);
  const reply = (parsed.inReplyTo || "").slice(0,512);
  const parents = [...new Set((reply+" "+references).match(/<[^\s<>@]{1,180}@[^\s<>@]{1,73}>/g) || [])];
  // Prefer the direct parent and the most recent ancestors. Do not index subjects as identities.
  const storedBody: StoredBody = {
    ...(parents.length ? {parents:parents.length>8 ? [parents[0],...parents.slice(-7)] : parents} : {}),
    text: limitedBody.text,
    ...(limitedHtml.text ? { html: limitedHtml.text } : {}),
    hasHtml: Boolean(parsed.html),
    truncated: limitedBody.truncated || limitedHtml.truncated
  };
  const senderCandidate = normalizeAddress(parsed.from?.address || message.from);
  const sender = isValidAddress(senderCandidate) ? senderCandidate : normalizeAddress(message.from);
  const replyTo = (parsed.replyTo || [])
    .map((entry) => normalizeAddress(entry.address || ""))
    .find(isValidAddress) || null;
  const to = [recipient];
  const cc = (parsed.cc || [])
    .map((entry) => normalizeAddress(entry.address || ""))
    .filter(isValidAddress);
  const objectKeys = [sourceKey, bodyKey, ...preparedAttachments.map((item) => item.objectKey)];

  try {
    await env.MAIL_STORE.put(sourceKey, raw, {
      httpMetadata: { contentType: "message/rfc822" }
    });
    await env.MAIL_STORE.put(bodyKey, JSON.stringify(storedBody), {
      httpMetadata: { contentType: "application/json; charset=utf-8" }
    });
    for (const attachment of preparedAttachments) {
      await env.MAIL_STORE.put(attachment.objectKey, attachment.content, {
        httpMetadata: { contentType: attachment.mimeType }
      });
    }

    const statements: D1PreparedStatement[] = [
      env.WEBMAIL_DB.prepare(
        `INSERT INTO messages
          (id, mailbox_id, mailbox, direction, sender, envelope_sender, reply_to,
           to_json, cc_json, bcc_json, subject,
           snippet, body_key, source_key, message_id, received_at, raw_size,
           recipient_count, attachment_count, is_read, delivery_status, body_truncated)
         VALUES (?, ?, ?, 'inbound', ?, ?, ?, ?, ?, '[]', ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 'received', ?)`
      ).bind(
        id,
        resolvedMailbox.id,
        mailbox,
        sender,
        envelopeSender,
        replyTo,
        JSON.stringify(to),
        JSON.stringify(cc),
        (parsed.subject || "").trim().slice(0, 998),
        makeSnippet(limitedBody.text),
        bodyKey,
        sourceKey,
        dedupeId,
        now,
        raw.byteLength,
        1 + cc.length,
        preparedAttachments.length,
        limitedBody.truncated || limitedHtml.truncated ? 1 : 0
      )
    ];

    for (const attachment of preparedAttachments) {
      statements.push(
        env.WEBMAIL_DB.prepare(
          `INSERT INTO attachments
            (id, message_id, filename, mime_type, byte_size, object_key, content_id, disposition)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
        ).bind(
          attachment.id,
          id,
          attachment.filename,
          attachment.mimeType,
          attachment.content.byteLength,
          attachment.objectKey,
          attachment.contentId,
          attachment.disposition
        )
      );
    }

    statements.push(enforceIndividualQuota(env,id,[resolvedMailbox.id]));
    await env.WEBMAIL_DB.batch(statements);
  } catch (error) {
    // A lost acknowledgement can follow a successful commit. Preserve its objects.
    const racedDuplicate = await env.WEBMAIL_DB.prepare(
      "SELECT id FROM messages WHERE mailbox = ? AND direction = 'inbound' AND message_id = ?"
    ).bind(mailbox, dedupeId).first<{ id: string }>();
    if (racedDuplicate?.id === id) return;
    await cleanupObjects(env, objectKeys);
    if (racedDuplicate) {
      console.info("inbound_duplicate_race_ignored");
      return;
    }
    const reason = error instanceof Error ? error.message : "";
    if (quotaRejected(error) || reason.includes("inbound_")) {
      message.setReject("Mailbox temporarily over quota");
      return;
    }
    throw error;
  }

  console.info("inbound_stored", {
    rawSize: raw.byteLength,
    attachments: preparedAttachments.length
  });
}
