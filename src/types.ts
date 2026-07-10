export interface EmailSender {
  send(message: {
    from: string;
    to: string | string[];
    subject: string;
    text?: string;
    html?: string;
    cc?: string[];
    bcc?: string[];
    replyTo?: string;
  }): Promise<{ messageId: string }>;
}

export interface Env {
  WEBMAIL_DB: D1Database;
  MAIL_STORE: R2Bucket;
  SEND_EMAIL: EmailSender;
  MAIL_DOMAIN: string;
  DEFAULT_FROM: string;
  ACCESS_REQUIRED: string;
  ADMIN_EMAILS: string;
  MAX_MESSAGE_BYTES: string;
}

export interface MessageRow {
  id: string;
  mailbox: string;
  direction: "inbound" | "outbound";
  sender: string;
  to_json: string;
  cc_json: string;
  bcc_json: string;
  subject: string;
  text_body: string | null;
  html_body: string | null;
  source_key: string | null;
  message_id: string | null;
  received_at: string;
  is_read: number;
  is_deleted: number;
}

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

export const MAX_RECIPIENTS = 50;
