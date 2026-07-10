import type { Env } from "./types";
import { MAX_RECIPIENTS } from "./types";
import {
  canonicalMailbox,
  isAdmin,
  isDomainAddress,
  isValidAddress,
  json,
  normalizeAddress,
  parseRecipients
} from "./utils";

export async function sendMessage(
  request: Request,
  env: Env,
  user: string
): Promise<Response> {
  const body = (await request.json()) as {
    from?: string;
    to?: string[];
    cc?: string[];
    bcc?: string[];
    subject?: string;
    text?: string;
    html?: string;
    replyTo?: string;
  };

  const to = parseRecipients(body.to);
  const cc = parseRecipients(body.cc);
  const bcc = parseRecipients(body.bcc);
  const totalRecipients = to.length + cc.length + bcc.length;

  if (!to.length) return json({ error: "At least one recipient is required" }, 400);
  if (totalRecipients > MAX_RECIPIENTS) {
    return json(
      { error: `A maximum of ${MAX_RECIPIENTS} recipients is allowed` },
      400
    );
  }

  const requestedFrom = body.from ? normalizeAddress(body.from) : null;
  const from = requestedFrom ||
    (isDomainAddress(user, env.MAIL_DOMAIN)
      ? user
      : normalizeAddress(env.DEFAULT_FROM));

  if (!isValidAddress(from) || !isDomainAddress(from, env.MAIL_DOMAIN)) {
    return json(
      { error: "Sender must belong to the configured mail domain" },
      400
    );
  }

  if (from !== normalizeAddress(user) && !isAdmin(user, env)) {
    return json({ error: "You cannot send from this address" }, 403);
  }

  const subject = (body.subject || "").trim().slice(0, 998);
  const text = body.text || "";
  const html = body.html || undefined;

  if (!text.trim() && !html?.trim()) {
    return json({ error: "Message body is required" }, 400);
  }

  const result = await env.SEND_EMAIL.send({
    from,
    to,
    ...(cc.length ? { cc } : {}),
    ...(bcc.length ? { bcc } : {}),
    ...(body.replyTo && isValidAddress(body.replyTo)
      ? { replyTo: normalizeAddress(body.replyTo) }
      : {}),
    subject,
    text,
    ...(html ? { html } : {})
  });

  const id = crypto.randomUUID();
  const now = new Date().toISOString();
  const sourceKey = `outbound/${now.slice(0, 10)}/${id}.json`;
  const record = {
    from,
    to,
    cc,
    bcc,
    subject,
    text,
    html: html ?? null,
    providerMessageId: result.messageId,
    sentAt: now
  };

  await env.MAIL_STORE.put(sourceKey, JSON.stringify(record), {
    httpMetadata: { contentType: "application/json; charset=utf-8" }
  });

  await env.WEBMAIL_DB.prepare(
    `INSERT INTO messages
      (id, mailbox, direction, sender, to_json, cc_json, bcc_json, subject,
       text_body, html_body, source_key, message_id, received_at, is_read)
     VALUES (?, ?, 'outbound', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)`
  ).bind(
    id,
    canonicalMailbox(from),
    from,
    JSON.stringify(to),
    JSON.stringify(cc),
    JSON.stringify(bcc),
    subject,
    text,
    html ?? null,
    sourceKey,
    result.messageId,
    now
  ).run();

  return json({ ok: true, id, messageId: result.messageId }, 201);
}
