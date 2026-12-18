export interface MessageRow {
  id: string;
  mailbox_id: string | null;
  mailbox: string;
  direction: "inbound" | "outbound";
  sender: string;
  envelope_sender: string;
  reply_to: string | null;
  to_json: string;
  cc_json: string;
  bcc_json: string;
  subject: string;
  snippet: string;
  body_key: string;
  source_key: string | null;
  message_id: string | null;
  client_request_id: string | null;
  received_at: string;
  raw_size: number;
  recipient_count: number;
  attachment_count: number;
  is_read: number;
  is_deleted: number;
  is_spam: number;
  is_archived: number;
  is_starred: number;
  deleted_at: string | null;
  delivery_status: "received" | "pending" | "accepted" | "failed" | "unknown";
  delivery_error: string | null;
  body_truncated: number;
}

export type MessageListRow = Omit<
  MessageRow,
  "body_key" | "envelope_sender"
>;

export interface AttachmentRow {
  id: string;
  message_id: string;
  filename: string;
  mime_type: string;
  byte_size: number;
  object_key: string;
  content_id: string | null;
  disposition: string;
}

export interface ParsedAttachment {
  filename?: string;
  mimeType?: string;
  content?: Uint8Array | ArrayBuffer;
  contentId?: string;
  disposition?: string;
}

export interface StoredBody {
  text: string;
  html?: string;
  hasHtml: boolean;
  truncated: boolean;
  importedDate?: string | null;
  parents?: string[];
}

export const MAX_RECIPIENTS = 50;

export type GlobalRole = "admin" | "user";
export type UserStatus = "pending" | "active" | "disabled" | "locked";
export type MailboxRole = "owner" | "member" | "readonly";
export type MailboxStatus = "pending" | "active" | "failed" | "disabled";

export interface UserRow {
  id: string;
  login: string;
  email: string;
  display_name: string;
  password_hash: string | null;
  password_salt: string | null;
  password_algorithm: "PBKDF2-HMAC-SHA-256";
  password_iterations: number;
  global_role: GlobalRole;
  status: UserStatus;
  must_change_password: number;
  failed_login_count: number;
  locked_until: string | null;
  last_login_at: string | null;
  created_at: string;
  updated_at: string;
  disabled_at: string | null;
}

export interface SessionRow {
  id: string;
  user_id: string;
  token_hash: string;
  csrf_token_hash: string;
  ip_hash: string;
  user_agent: string;
  created_at: string;
  last_seen_at: string;
  expires_at: string;
  revoked_at: string | null;
  revocation_reason: string | null;
}

export interface PrincipalMailbox {
  id: string;
  address: string;
  localPart: string;
  role: MailboxRole;
  status: MailboxStatus;
  plusAddressing: boolean;
}

export interface Principal {
  sessionId: string;
  sessionExpiresAt: string;
  csrfTokenHash: string;
  ipHash: string;
  user: {
    id: string;
    login: string;
    email: string;
    displayName: string;
    globalRole: GlobalRole;
    status: UserStatus;
    mustChangePassword: boolean;
  };
  mailboxes: PrincipalMailbox[];
}
