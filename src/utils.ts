import type { Env, MessageRow } from "./types";

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
      "x-content-type-options": "nosniff"
    }
  });
}

export function normalizeAddress(value: string): string {
  const trimmed = value.trim().toLowerCase();
  const bracketed = trimmed.match(/<([^>]+)>$/);
  return (bracketed?.[1] ?? trimmed).trim();
}

export function canonicalMailbox(value: string): string {
  const normalized = normalizeAddress(value);
  const at = normalized.lastIndexOf("@");
  if (at < 1) return normalized;
  const local = normalized.slice(0, at).split("+", 1)[0];
  return `${local}@${normalized.slice(at + 1)}`;
}

export function isValidAddress(value: string): boolean {
  return EMAIL_PATTERN.test(normalizeAddress(value));
}

export function isDomainAddress(value: string, domain: string): boolean {
  return normalizeAddress(value).endsWith(`@${domain.toLowerCase()}`);
}

function adminEmails(env: Env): Set<string> {
  return new Set(
    env.ADMIN_EMAILS.split(",")
      .map(normalizeAddress)
      .filter(Boolean)
  );
}

export function isAdmin(user: string, env: Env): boolean {
  return adminEmails(env).has(normalizeAddress(user));
}

export function currentUser(request: Request, env: Env): string | null {
  const accessEmail = request.headers.get("cf-access-authenticated-user-email");
  if (accessEmail) return normalizeAddress(accessEmail);

  if (env.ACCESS_REQUIRED !== "true") {
    return normalizeAddress(request.headers.get("x-dev-user") || env.DEFAULT_FROM);
  }

  return null;
}

export function canAccessMailbox(user: string, mailbox: string, env: Env): boolean {
  return normalizeAddress(user) === canonicalMailbox(mailbox) || isAdmin(user, env);
}

export function parseStringArray(value: string): string[] {
  try {
    const parsed = JSON.parse(value);
    return Array.isArray(parsed)
      ? parsed.filter((item): item is string => typeof item === "string")
      : [];
  } catch {
    return [];
  }
}

export function parseLimit(value: string | null): number {
  const parsed = Number(value ?? 50);
  if (!Number.isFinite(parsed)) return 50;
  return Math.max(1, Math.min(100, Math.floor(parsed)));
}

export function safeFilename(value: string): string {
  const cleaned = value.replace(/[\u0000-\u001f\u007f/\\:*?"<>|]+/g, "_").trim();
  return cleaned.slice(0, 180) || "attachment.bin";
}

export function checkSameOrigin(request: Request): boolean {
  const origin = request.headers.get("origin");
  if (!origin) return true;
  return origin === new URL(request.url).origin;
}

export function messageDto(row: MessageRow): Record<string, unknown> {
  return {
    id: row.id,
    mailbox: row.mailbox,
    direction: row.direction,
    sender: row.sender,
    to: parseStringArray(row.to_json),
    cc: parseStringArray(row.cc_json),
    bcc: parseStringArray(row.bcc_json),
    subject: row.subject,
    text_body: row.text_body,
    html_body: row.html_body,
    message_id: row.message_id,
    received_at: row.received_at,
    is_read: row.is_read === 1
  };
}

export function parseRecipients(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter((item): item is string => typeof item === "string")
    .map(normalizeAddress)
    .filter(isValidAddress);
}
