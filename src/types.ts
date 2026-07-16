export interface MessageRow {
  id: string;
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
  deleted_at: string | null;
  delivery_status: "received" | "pending" | "accepted" | "failed";
  delivery_error: string | null;
  body_truncated: number;
}

export type MessageListRow = Omit<
  MessageRow,
  "body_key" | "source_key" | "envelope_sender"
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
  hasHtml: boolean;
  truncated: boolean;
}

export const MAX_RECIPIENTS = 50;
