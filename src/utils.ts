import type { MessageListRow, MessageRow } from "./types";

const EMAIL_PATTERN = /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export class HttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly code = "request_error"
  ) {
    super(message);
    this.name = "HttpError";
  }
}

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
  const normalized = normalizeAddress(value);
  return normalized.length <= 254 && EMAIL_PATTERN.test(normalized);
}

export function isDomainAddress(value: string, domain: string): boolean {
  const normalized = normalizeAddress(value);
  const at = normalized.lastIndexOf("@");
  return at > 0 && normalized.slice(at + 1) === domain.trim().toLowerCase();
}

export function parseStringArray(value: string): string[] {
  try {
    const parsed: unknown = JSON.parse(value);
    return Array.isArray(parsed)
      ? parsed.filter((item): item is string => typeof item === "string")
      : [];
  } catch {
    return [];
  }
}

export function parseLimit(value: string | null): number {
  const parsed = Number(value ?? 30);
  if (!Number.isFinite(parsed)) return 30;
  return Math.max(1, Math.min(50, Math.floor(parsed)));
}

export function positiveInteger(value: string | undefined, fallback: number): number {
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed <= 0) return fallback;
  return parsed;
}

export function safeFilename(value: string): string {
  const cleaned = value.replace(/[\u0000-\u001f\u007f/\\:*?"<>|]+/g, "_").trim();
  return cleaned.slice(0, 180) || "attachment.bin";
}

export function safeMimeType(value: string): string {
  return /^[a-z0-9!#$&^_.+-]+\/[a-z0-9!#$&^_.+-]+$/i.test(value)
    ? value.toLowerCase()
    : "application/octet-stream";
}

export function checkSameOrigin(request: Request): boolean {
  const origin = request.headers.get("origin");
  return origin === new URL(request.url).origin;
}

export function isUuid(value: string): boolean {
  return UUID_PATTERN.test(value);
}

export function messageDto(row: MessageRow | MessageListRow): Record<string, unknown> {
  return {
    id: row.id,
    mailbox: row.mailbox,
    direction: row.direction,
    sender: row.sender,
    replyTo: row.reply_to,
    to: parseStringArray(row.to_json),
    cc: parseStringArray(row.cc_json),
    bcc: parseStringArray(row.bcc_json),
    subject: row.subject,
    snippet: row.snippet,
    messageId: row.message_id,
    imported: row.source_key?.startsWith("raw/import/") === true,
    receivedAt: row.received_at,
    attachmentCount: row.attachment_count,
    isRead: row.is_read === 1,
    isDeleted: row.is_deleted === 1,
    isSpam: row.is_spam === 1,
    isArchived: row.is_archived === 1,
    isStarred: row.is_starred === 1,
    deletedAt: row.deleted_at,
    deliveryStatus: row.delivery_status,
    deliveryError: row.delivery_error,
    bodyTruncated: row.body_truncated === 1
  };
}

export function parseAddressList(value: string): { addresses: string[]; invalid: string[] } {
  const candidates = value
    .split(/[;,\n]/)
    .map(normalizeAddress)
    .filter(Boolean);
  return {
    addresses: [...new Set(candidates.filter(isValidAddress))],
    invalid: candidates.filter((item) => !isValidAddress(item))
  };
}

export function textFromHtml(html: string): string {
  return html
    .replace(/<(script|style)[^>]*>[\s\S]*?<\/\1>/gi, " ")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(p|div|li|tr|h[1-6])>/gi, "\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&#(\d+);/g, (entity, code: string) => {
      const point = Number(code);
      return Number.isInteger(point) && point >= 0 && point <= 0x10ffff
        ? String.fromCodePoint(point)
        : entity;
    })
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export function truncateUtf8(value: string, maxBytes: number): { text: string; truncated: boolean } {
  const encoder = new TextEncoder();
  if (encoder.encode(value).byteLength <= maxBytes) return { text: value, truncated: false };

  let text = "";
  let bytes = 0;
  for (const character of value) {
    const characterBytes = encoder.encode(character).byteLength;
    if (bytes + characterBytes > maxBytes) break;
    text += character;
    bytes += characterBytes;
  }
  return { text, truncated: true };
}

export function makeSnippet(value: string): string {
  return value.replace(/\s+/g, " ").trim().slice(0, 220);
}
