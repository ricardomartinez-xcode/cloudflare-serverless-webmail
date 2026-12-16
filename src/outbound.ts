import { individualOverQuota, enforceIndividualQuota, quotaRejected } from "./individual-quota";
import { planInternalMail, prepareInternalCopies } from "./internal-mail";
import { smtp2goEnabled, reserveSmtp2go, sendSmtp2go, smtp2goCycle, SMTP2GO_RESERVE } from "./smtp2go";
import { blockedAttachment, contentBlock } from "./attachment-policy";
import type { StoredBody } from "./types";
import type { Principal } from "./types";
import { MAX_RECIPIENTS } from "./types";
import { requireMailboxRole } from "./authorization";
import { writeAudit } from "./auth";
import { limitSignupSend } from "./tenant-signup";
import {
  HttpError,
  isUuid,
  isValidAddress,
  json,
  makeSnippet,
  normalizeAddress,
  parseAddressList,
  positiveInteger,
  safeFilename,
  safeMimeType,
  truncateUtf8
} from "./utils";

interface PreparedAttachment {
  id: string;
  filename: string;
  mimeType: string;
  content: ArrayBuffer;
  objectKey: string;
}

interface ExistingSend {
  id: string;
  delivery_status: string;
  message_id: string | null;
}

interface OutboxMarker {
  id: string;
  status: "sending" | "accepted" | "failed" | "unknown";
  createdAt: string;
  messageId?: string;
  error?: string;
}

const OUTBOUND_MAILBOX_MINUTE_LIMIT = 10;
const OUTBOUND_DAILY_RECIPIENT_LIMIT = 180;

async function finalizeOutboxMarker(
  env: Env,
  markerKey: string,
  marker: OutboxMarker
): Promise<void> {
  if (marker.status === "accepted" && marker.messageId) {
    await env.WEBMAIL_DB.prepare(
      "UPDATE messages SET delivery_status = 'accepted', message_id = ?, delivery_error = NULL WHERE id = ?"
    ).bind(marker.messageId, marker.id).run();
  } else if (marker.status === "failed" || marker.status === "unknown") {
    await env.WEBMAIL_DB.prepare(
      "UPDATE messages SET delivery_status = ?, delivery_error = ? WHERE id = ? AND delivery_status = 'pending'"
    ).bind(marker.status, marker.error || `delivery_${marker.status}`, marker.id).run();
  } else {
    const createdAt = new Date(marker.createdAt).getTime();
    if (!Number.isFinite(createdAt) || Date.now() - createdAt < 15 * 60_000) return;
    await env.WEBMAIL_DB.prepare(
      "UPDATE messages SET delivery_status = 'unknown', delivery_error = 'delivery_outcome_unknown' WHERE id = ? AND delivery_status = 'pending'"
    ).bind(marker.id).run();
  }
  await env.MAIL_STORE.delete(markerKey);
}

export async function reconcileAcceptedOutbox(env: Env): Promise<void> {
  const listed = await env.MAIL_STORE.list({ prefix: "outbox/attempts/", limit: 100 });
  let reconciled = 0;
  for (const entry of listed.objects) {
    try {
      const object = await env.MAIL_STORE.get(entry.key);
      if (!object) continue;
      const marker = JSON.parse(await object.text()) as Partial<OutboxMarker>;
      if (
        !isUuid(marker.id || "") ||
        !["sending", "accepted", "failed", "unknown"].includes(marker.status || "") ||
        typeof marker.createdAt !== "string" ||
        (marker.status === "accepted" && typeof marker.messageId !== "string")
      ) {
        console.error("outbox_marker_invalid");
        continue;
      }
      await finalizeOutboxMarker(env, entry.key, marker as OutboxMarker);
      reconciled += 1;
    } catch (error) {
      console.error("outbox_reconciliation_failed");
    }
  }
  console.info("outbox_reconciliation_completed", { reconciled });
}

function formString(form: FormData, name: string): string {
  const value = form.get(name);
  return typeof value === "string" ? value : "";
}

async function cleanupObjects(env: Env, keys: string[]): Promise<void> {
  for (const key of keys) {
    try {
      await env.MAIL_STORE.delete(key);
    } catch (error) {
      console.error("outbound_r2_cleanup_failed");
    }
  }
}

function idempotentResponse(existing: ExistingSend): Response {
  if (existing.delivery_status === "accepted") {
    return json({
      ok: true,
      id: existing.id,
      messageId: existing.message_id,
      deliveryStatus: "accepted",
      idempotent: true
    });
  }
  if (existing.delivery_status === "pending") {
    return json({
      ok: true,
      id: existing.id,
      deliveryStatus: "pending",
      idempotent: true
    }, 202);
  }
  if (existing.delivery_status === "unknown") {
    return json({
      error: "The provider outcome is unknown; sending this draft again could create a duplicate",
      code: "delivery_outcome_unknown",
      id: existing.id
    }, 409);
  }
  return json({
    error: "This draft was already attempted and was not accepted",
    code: "idempotency_conflict",
    id: existing.id
  }, 409);
}

function storageFull() {
  return json({error:"Un buzón alcanzó su límite de almacenamiento.",code:"mailbox_full"},413);
}

export async function sendMessage(
  request: Request,
  env: Env,
  principal: Principal,
  ctx: ExecutionContext
): Promise<Response> {
  if (!request.headers.get("content-type")?.toLowerCase().startsWith("multipart/form-data")) {
    return json({ error: "multipart/form-data is required" }, 415);
  }

  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    throw new HttpError(400, "Invalid form data");
  }

  const clientRequestId = formString(form, "clientRequestId").trim();
  if (!isUuid(clientRequestId)) {
    return json({ error: "A valid clientRequestId is required" }, 400);
  }

  const requestedFrom = normalizeAddress(formString(form, "from"));
  const mailboxIdentifier = formString(form, "mailboxId").trim() || requestedFrom;
  const authorizedMailbox = await requireMailboxRole(
    env,
    principal,
    mailboxIdentifier,
    ["owner", "member"]
  );
  const from = authorizedMailbox.address;
  if (requestedFrom && requestedFrom !== from) {
    return json({ error: "You cannot send from this address" }, 403);
  }

  const mailbox = from;
  const existing = await env.WEBMAIL_DB.prepare(
    `SELECT id, delivery_status, message_id FROM messages
     WHERE mailbox_id = ? AND direction = 'outbound' AND client_request_id = ?`
  ).bind(authorizedMailbox.id, clientRequestId).first<ExistingSend>();
  if (existing) return idempotentResponse(existing);

  const parsedTo = parseAddressList(formString(form, "to"));
  const parsedCc = parseAddressList(formString(form, "cc"));
  const parsedBcc = parseAddressList(formString(form, "bcc"));
  const invalid = [...parsedTo.invalid, ...parsedCc.invalid, ...parsedBcc.invalid];
  if (invalid.length) return json({ error: "One or more recipients are invalid" }, 400);

  const to = parsedTo.addresses;
  const toSet = new Set(to);
  const cc = parsedCc.addresses.filter((address) => !toSet.has(address));
  const visibleSet = new Set([...to, ...cc]);
  const bcc = parsedBcc.addresses.filter((address) => !visibleSet.has(address));
  const totalRecipients = to.length + cc.length + bcc.length;
  if (!to.length) return json({ error: "At least one To recipient is required" }, 400);
  if (totalRecipients > MAX_RECIPIENTS) {
    return json({ error: `A maximum of ${MAX_RECIPIENTS} recipients is allowed` }, 400);
  }

  const individual = !!await env.WEBMAIL_DB.prepare(
    "SELECT 1 FROM tenant_signups WHERE (user_id=? OR mailbox_id=?) AND verified_contact_hash LIKE 'native:%'"
  ).bind(principal.user.id,authorizedMailbox.id).first();
  const internalTargets = await planInternalMail(env, [...to,...cc,...bcc], individual);
  if (individual && !internalTargets) {
    return json({error:"Las cuentas de registro abierto solo pueden enviar a buzones de RelNets Mail.",code:"internal_only"},403);
  }
  if (individual && formString(form,"replyTo") && normalizeAddress(formString(form,"replyTo")) !== from) {
    return json({error:"Usa tu propia dirección para las respuestas."},400);
  }
  const useSmtp2go = !internalTargets && smtp2goEnabled(env, from);
  if (useSmtp2go) {
    if (formString(form,"smtp2goConsent")!=="yes") return json({code:"smtp2go_consent_required",error:"Confirma que los destinatarios tienen una relación legítima contigo o han solicitado el mensaje."},400);
    // A provider-side check supplements the atomic local reservation. It is not
    // a substitute for the provider's hard free-plan limit.
    const cycle=await smtp2goCycle(env);
    if (!cycle || cycle.remaining-totalRecipients<SMTP2GO_RESERVE) return json({code:"smtp2go_quota",error:"Cuota externa no disponible o reserva mensual alcanzada."},429);
  }
  await limitSignupSend(env, principal.user.id, totalRecipients);
  const replyToCandidate = normalizeAddress(formString(form, "replyTo"));
  if (replyToCandidate && !isValidAddress(replyToCandidate)) {
    return json({ error: "Reply-To is invalid" }, 400);
  }
  const subject = formString(form, "subject").trim().slice(0, 998);
  const rawText = formString(form, "text");
  if (!rawText.trim()) return json({ error: "Message body is required" }, 400);
  const bodyLimit = positiveInteger(env.MAX_BODY_BYTES, 2 * 1024 * 1024);
  const limitedText = truncateUtf8(rawText, bodyLimit);
  if (limitedText.truncated) return json({ error: "Message body exceeds the size limit" }, 413);

  const maxAttachments = positiveInteger(env.MAX_OUTBOUND_ATTACHMENTS, 10);
  const maxAttachmentBytes = positiveInteger(
    env.MAX_OUTBOUND_ATTACHMENT_BYTES,
    3 * 1024 * 1024
  );
  const attachmentEntries = form.getAll("attachments");
  if (attachmentEntries.some((entry) => typeof entry === "string")) {
    return json({ error: "Invalid attachment payload" }, 400);
  }
  const files = attachmentEntries as File[];
  if (files.length && rawText.includes("-----BEGIN PGP MESSAGE-----")) {
    return json({error:"No se admiten adjuntos sin cifrar junto al texto OpenPGP."},400);
  }
  if (files.length > maxAttachments) {
    return json({ error: `A maximum of ${maxAttachments} attachments is allowed` }, 400);
  }
  const totalAttachmentBytes = files.reduce((total, file) => total + file.size, 0);
  if (totalAttachmentBytes > maxAttachmentBytes) {
    return json({ error: "Attachments exceed the size limit" }, 413);
  }
  const textBytes = new TextEncoder().encode(rawText).byteLength;
  const estimatedMimeBytes = textBytes + Math.ceil(totalAttachmentBytes / 3) * 4 + 64 * 1024;
  if (estimatedMimeBytes > 4_500_000) {
    return json({ error: "The composed email would exceed the provider size limit" }, 413);
  }

  const minuteStart = new Date(Date.now() - 60_000).toISOString();
  const dayStart = new Date(Date.now() - 86_400_000).toISOString();
  const usage = await env.WEBMAIL_DB.prepare(
    `SELECT
       COALESCE(SUM(CASE WHEN mailbox_id = ? AND received_at >= ? THEN 1 ELSE 0 END), 0) AS minute_count,
       COALESCE(SUM(recipient_count), 0) AS day_recipient_count
     FROM messages
     WHERE direction = 'outbound'
       AND delivery_status IN ('pending', 'accepted') AND received_at >= ?`
  ).bind(authorizedMailbox.id, minuteStart, dayStart).first<{
    minute_count: number;
    day_recipient_count: number;
  }>();
  if ((usage?.minute_count ?? 0) >= OUTBOUND_MAILBOX_MINUTE_LIMIT) {
    return json({ error: "Send rate limit reached. Try again shortly." }, 429);
  }
  if ((usage?.day_recipient_count ?? 0) + totalRecipients > OUTBOUND_DAILY_RECIPIENT_LIMIT) {
    return json({ error: "Daily send limit reached." }, 429);
  }

  const id = crypto.randomUUID();
  const now = new Date().toISOString();
  const datePath = now.slice(0, 10);
  const internalMessageId = `<${id}@${from.split("@").at(-1)}>`;
  const bodyKey = `bodies/outbound/${datePath}/${id}.json`;
  const storedBody: StoredBody = { text: rawText, hasHtml: false, truncated: false };
  const preparedAttachments: PreparedAttachment[] = [];
  for (const file of files) {
    const attachmentId = crypto.randomUUID();
    const filename = safeFilename(file.name || "attachment.bin");
    const mimeType = safeMimeType(file.type || "application/octet-stream");
    const content = await file.arrayBuffer();
    const reason = contentBlock(filename, mimeType, new Uint8Array(content));
    if (reason) return blockedAttachment(reason);
    preparedAttachments.push({
      id: attachmentId,
      filename,
      mimeType,
      content,
      objectKey: `attachments/${id}/${attachmentId}-${filename}`
    });
  }
  if (internalTargets) {
    const copies = new Map(internalTargets.map(target=>[target.id,estimatedMimeBytes]));
    copies.set(authorizedMailbox.id,(copies.get(authorizedMailbox.id) || 0)+estimatedMimeBytes);
    for (const [mailboxId,bytes] of copies) {
      if (await individualOverQuota(env,mailboxId,bytes)) return storageFull();
    }
  }
  const objectKeys = [bodyKey, ...preparedAttachments.map((item) => item.objectKey)];

  try {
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
           snippet, body_key, message_id, client_request_id, received_at, raw_size,
           recipient_count, attachment_count, is_read, delivery_status, body_truncated)
         VALUES (?, ?, ?, 'outbound', ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?, ?, ?, 1, 'pending', 0)`
      ).bind(
        id,
        authorizedMailbox.id,
        mailbox,
        from,
        from,
        replyToCandidate || null,
        JSON.stringify(to),
        JSON.stringify(cc),
        JSON.stringify(bcc),
        subject,
        makeSnippet(rawText),
        bodyKey,
        clientRequestId,
        now,
        estimatedMimeBytes,
        totalRecipients,
        preparedAttachments.length
      )
    ];
    for (const attachment of preparedAttachments) {
      statements.push(
        env.WEBMAIL_DB.prepare(
          `INSERT INTO attachments
            (id, message_id, filename, mime_type, byte_size, object_key, content_id, disposition)
           VALUES (?, ?, ?, ?, ?, ?, NULL, 'attachment')`
        ).bind(
          attachment.id,
          id,
          attachment.filename,
          attachment.mimeType,
          attachment.content.byteLength,
          attachment.objectKey
        )
      );
    }
    if (internalTargets) {
      statements.push(...await prepareInternalCopies(env,internalTargets,{
        from,to,cc,replyTo:replyToCandidate || null,subject,body:storedBody,attachments:preparedAttachments,
        now,rawSize:estimatedMimeBytes,messageId:internalMessageId
      },objectKeys));
      statements.push(env.WEBMAIL_DB.prepare(
        "UPDATE messages SET delivery_status='accepted',message_id=? WHERE id=?"
      ).bind(internalMessageId,id));
    }
    // Recheck the sender after R2 staging. Do not commit a send from a revoked mailbox.
    statements.push(env.WEBMAIL_DB.prepare(`UPDATE messages SET mailbox=NULL WHERE id=? AND NOT EXISTS (
      SELECT 1 FROM mailbox_members mm JOIN mailboxes m ON m.id=mm.mailbox_id
      JOIN mailbox_provisioning p ON p.mailbox_id=m.id AND p.provider='cloudflare_email_routing'
      JOIN users u ON u.id=mm.user_id
      WHERE m.id=? AND m.address=? AND m.deleted_at IS NULL AND m.status='active' AND p.status='active'
        AND u.id=? AND u.status='active' AND mm.role IN ('owner','member')
    )`).bind(id,authorizedMailbox.id,from,principal.user.id));
    statements.push(enforceIndividualQuota(env,id,[authorizedMailbox.id,...(internalTargets||[]).map(target=>target.id)]));
    if (useSmtp2go) statements.push(reserveSmtp2go(env, id, totalRecipients));
    await env.WEBMAIL_DB.batch(statements);
  } catch (error) {
    // Confirm absence before cleanup: an ambiguous database response may have committed.
    const raced = await env.WEBMAIL_DB.prepare(
      `SELECT id, delivery_status, message_id FROM messages
       WHERE mailbox_id = ? AND direction = 'outbound' AND client_request_id = ?`
    ).bind(authorizedMailbox.id, clientRequestId).first<ExistingSend>();
    if (!raced || raced.id !== id) await cleanupObjects(env, objectKeys);
    if (raced) return idempotentResponse(raced);
    const reason = error instanceof Error ? error.message : "";
    if (quotaRejected(error)) return storageFull();
    if (reason.includes("NOT NULL constraint failed: messages.mailbox")) {
      return json({error:"Cambió el acceso al buzón o el destino. Actualiza antes de enviar.",code:"mailbox_changed"},409);
    }
    if (reason.includes("smtp2go_quota_guard")) {
      return json({ error: "SMTP2GO free-plan sending budget reached.", code: "smtp2go_quota" }, 429);
    }
    if (reason.includes("outbound_minute_limit")) {
      return json({ error: "Send rate limit reached. Try again shortly." }, 429);
    }
    if (reason.includes("outbound_daily_limit")) {
      return json({ error: "Daily send limit reached." }, 429);
    }
    throw error;
  }

  ctx.waitUntil(writeAudit(env, principal.user.id, "mail.send_attempted", "message", id, {
    mailboxId: authorizedMailbox.id,
    transport: internalTargets ? "internal" : useSmtp2go ? "smtp2go" : "cloudflare",
    recipientCount: totalRecipients
  }, principal.ipHash).catch((error) => {
    console.error("outbound_audit_failed");
  }));

  if (internalTargets) {
    ctx.waitUntil(writeAudit(env, principal.user.id, "mail.send_accepted", "message", id, {
      mailboxId: authorizedMailbox.id, recipientCount: totalRecipients, transport:"internal"
    },principal.ipHash).catch(() => console.error("internal_audit_failed")));
    return json({ok:true,accepted:true,id,messageId:internalMessageId,deliveryStatus:"accepted",transport:"internal"},201);
  }
  const markerKey = `outbox/attempts/${id}.json`;
  const sendingMarker: OutboxMarker = { id, status: "sending", createdAt: now };
  try {
    await env.MAIL_STORE.put(markerKey, JSON.stringify(sendingMarker), {
      httpMetadata: { contentType: "application/json; charset=utf-8" }
    });
  } catch (error) {
    console.error("outbox_attempt_marker_failed");
    await env.WEBMAIL_DB.prepare(
      "UPDATE messages SET delivery_status = 'failed', delivery_error = 'outbox_unavailable' WHERE id = ?"
    ).bind(id).run();
    return json({
      error: "The message was not sent because delivery tracking is unavailable",
      code: "outbox_unavailable",
      id
    }, 503);
  }

  let result: { messageId: string };
  try {
    const builder: EmailMessageBuilder = {
      from,
      to,
      ...(cc.length ? { cc } : {}),
      ...(bcc.length ? { bcc } : {}),
      ...(replyToCandidate ? { replyTo: replyToCandidate } : {}),
      subject,
      text: rawText,
      ...(preparedAttachments.length
        ? {
            attachments: preparedAttachments.map((attachment) => ({
              disposition: "attachment" as const,
              filename: attachment.filename,
              type: attachment.mimeType,
              content: attachment.content
            }))
          }
        : {})
    };
    result = useSmtp2go
      ? await sendSmtp2go(env, {from, to, cc, bcc, replyTo: replyToCandidate || undefined,
          subject, text: rawText, attachments: preparedAttachments})
      : await env.SEND_EMAIL.send(builder);
  } catch (error) {
    console.error("email_service_send_failed");
    const marker: OutboxMarker = {
      id,
      status: "unknown",
      createdAt: now,
      error: "delivery_outcome_unknown"
    };
    try {
      await env.MAIL_STORE.put(markerKey, JSON.stringify(marker), {
        httpMetadata: { contentType: "application/json; charset=utf-8" }
      });
    } catch (markerError) {
      console.error("outbox_unknown_marker_failed");
    }
    try {
      await env.WEBMAIL_DB.prepare(
        "UPDATE messages SET delivery_status = 'unknown', delivery_error = 'delivery_outcome_unknown' WHERE id = ?"
      ).bind(id).run();
      ctx.waitUntil(
        env.MAIL_STORE.delete(markerKey).catch((cleanupError) => {
          console.error("outbox_unknown_marker_cleanup_failed");
        })
      );
    } catch (statusError) {
      console.error("outbound_unknown_status_failed");
      ctx.waitUntil(
        finalizeOutboxMarker(env, markerKey, marker).catch((reconciliationError) => {
          console.error("outbox_unknown_reconciliation_failed");
        })
      );
    }
    return json({
      error: "The delivery provider did not confirm the final outcome; retrying could create a duplicate",
      code: "delivery_outcome_unknown",
      id
    }, 503);
  }

  const marker: OutboxMarker = {
    id,
    status: "accepted",
    messageId: result.messageId,
    createdAt: now
  };
  try {
    await env.MAIL_STORE.put(markerKey, JSON.stringify(marker), {
      httpMetadata: { contentType: "application/json; charset=utf-8" }
    });
  } catch (error) {
    console.error("outbox_marker_write_failed");
  }

  try {
    await env.WEBMAIL_DB.prepare(
      "UPDATE messages SET delivery_status = 'accepted', message_id = ?, delivery_error = NULL WHERE id = ?"
    ).bind(result.messageId, id).run();
    ctx.waitUntil(
      env.MAIL_STORE.delete(markerKey).catch((error) => {
        console.error("accepted outbox marker cleanup failed");
      })
    );
  } catch (error) {
    console.error("outbound_status_reconciliation_needed");
    ctx.waitUntil(
      finalizeOutboxMarker(env, markerKey, marker).catch((reconciliationError) => {
        console.error("outbox_reconciliation_retry_failed");
      })
    );
    return json({
      ok: true,
      accepted: true,
      id,
      messageId: result.messageId,
      deliveryStatus: "pending"
    }, 202);
  }

  console.info("outbound_accepted", {
    recipients: totalRecipients,
    attachments: preparedAttachments.length
  });
  ctx.waitUntil(writeAudit(env, principal.user.id, "mail.send_accepted", "message", id, {
    mailboxId: authorizedMailbox.id,
    recipientCount: totalRecipients,
    transport: useSmtp2go ? "smtp2go" : "cloudflare"
  }, principal.ipHash).catch((error) => {
    console.error("outbound_accept_audit_failed");
  }));
  return json({
    ok: true,
    accepted: true,
    id,
    messageId: result.messageId,
    deliveryStatus: "accepted"
  }, 201);
}
