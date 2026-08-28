import type { MailboxRole, MailboxStatus, Principal } from "./types";
import { canonicalMailbox, HttpError, isValidAddress, normalizeAddress } from "./utils";

export interface AuthorizedMailbox {
  id: string;
  address: string;
  localPart: string;
  role: MailboxRole;
  status: MailboxStatus;
  plusAddressing: boolean;
  provisioningStatus: "pending" | "active" | "failed" | "disabled";
}

export interface ActiveRecipientMailbox {
  id: string;
  address: string;
  plusAddressing: boolean;
}

export function routingMode(env: Env): "catch_all" | "explicit_rules" {
  if (String(env.EMAIL_ROUTING_MODE) === "explicit_rules") return "explicit_rules";
  if (String(env.EMAIL_ROUTING_MODE) === "catch_all") return "catch_all";
  throw new HttpError(503, "Email Routing mode is invalid", "email_routing_mode_invalid");
}

export async function requireMailboxRole(
  env: Env,
  principal: Principal,
  mailboxIdentifier: string,
  allowedRoles: readonly MailboxRole[]
): Promise<AuthorizedMailbox> {
  const normalized = canonicalMailbox(mailboxIdentifier);
  const mailbox = await env.WEBMAIL_DB.prepare(
    `SELECT
       m.id, m.address, m.local_part, m.status, m.plus_addressing,
       mm.role, p.status AS provisioning_status
     FROM mailbox_members mm
     JOIN mailboxes m ON m.id = mm.mailbox_id
     LEFT JOIN mailbox_provisioning p
       ON p.mailbox_id = m.id AND p.provider = 'cloudflare_email_routing'
     WHERE mm.user_id = ?
       AND (m.id = ? OR m.address = ? COLLATE NOCASE)
       AND m.deleted_at IS NULL
     LIMIT 1`
  ).bind(principal.user.id, mailboxIdentifier, normalized).first<{
    id: string;
    address: string;
    local_part: string;
    status: MailboxStatus;
    plus_addressing: number;
    role: MailboxRole;
    provisioning_status: AuthorizedMailbox["provisioningStatus"] | null;
  }>();

  if (!mailbox || !allowedRoles.includes(mailbox.role)) {
    throw new HttpError(403, "Forbidden", "mailbox_forbidden");
  }
  if (mailbox.status !== "active" || mailbox.provisioning_status !== "active") {
    throw new HttpError(409, "Mailbox is not active", "mailbox_unavailable");
  }

  return {
    id: mailbox.id,
    address: mailbox.address,
    localPart: mailbox.local_part,
    role: mailbox.role,
    status: mailbox.status,
    plusAddressing: mailbox.plus_addressing === 1,
    provisioningStatus: mailbox.provisioning_status
  };
}

type RecipientRow = {
  id: string;
  address: string;
  plus_addressing: number;
};

async function lookupActiveRecipient(
  env: Env,
  address: string,
  requirePlus: boolean
): Promise<RecipientRow | null> {
  const exact = await env.WEBMAIL_DB.prepare(
    `SELECT m.id, m.address, m.plus_addressing
     FROM mailboxes m
     JOIN mailbox_provisioning p
       ON p.mailbox_id = m.id AND p.provider = 'cloudflare_email_routing'
     WHERE m.address = ? COLLATE NOCASE
       AND m.status = 'active' AND m.deleted_at IS NULL
       AND p.mode = ? AND p.status = 'active'
       ${requirePlus ? "AND m.plus_addressing = 1" : ""}
     LIMIT 1`
  ).bind(address, routingMode(env)).first<RecipientRow>();

  if (exact) return exact;

  return env.WEBMAIL_DB.prepare(
    `SELECT m.id, m.address, m.plus_addressing
     FROM mailbox_aliases a
     JOIN mailboxes m ON m.id = a.mailbox_id
     JOIN mailbox_provisioning p
       ON p.mailbox_id = m.id AND p.provider = 'cloudflare_email_routing'
     WHERE a.address = ? COLLATE NOCASE
       AND m.status = 'active' AND m.deleted_at IS NULL
       AND p.mode = ? AND p.status = 'active'
       ${requirePlus ? "AND m.plus_addressing = 1" : ""}
     LIMIT 1`
  ).bind(address, routingMode(env)).first<RecipientRow>();
}

export async function resolveActiveRecipient(
  env: Env,
  recipientValue: string
): Promise<ActiveRecipientMailbox | null> {
  const recipient = normalizeAddress(recipientValue);
  if (!isValidAddress(recipient)) return null;

  const exact = await lookupActiveRecipient(env, recipient, false);
  if (exact) {
    return {
      id: exact.id,
      address: exact.address,
      plusAddressing: exact.plus_addressing === 1
    };
  }

  if (routingMode(env) !== "catch_all") return null;

  const at = recipient.lastIndexOf("@");
  const plus = recipient.slice(0, at).indexOf("+");
  if (at < 1 || plus < 1) return null;

  const base = `${recipient.slice(0, plus)}@${recipient.slice(at + 1)}`;
  const tagged = await lookupActiveRecipient(env, base, true);
  return tagged
    ? { id: tagged.id, address: tagged.address, plusAddressing: true }
    : null;
}

export function validateLocalPart(value: unknown): string {
  if (typeof value !== "string") {
    throw new HttpError(400, "Invalid mailbox local part", "invalid_local_part");
  }
  const localPart = value.trim().toLowerCase();
  if (
    localPart.length < 1 ||
    localPart.length > 64 ||
    !/^[a-z0-9](?:[a-z0-9._-]*[a-z0-9])?$/.test(localPart) ||
    localPart.includes("..")
  ) {
    throw new HttpError(
      400,
      "El buzón solo admite letras ASCII, números, punto, guion y guion bajo",
      "invalid_local_part"
    );
  }
  return localPart;
}
