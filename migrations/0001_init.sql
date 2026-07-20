PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS messages (
  id TEXT PRIMARY KEY,
  mailbox TEXT NOT NULL,
  direction TEXT NOT NULL CHECK (direction IN ('inbound', 'outbound')),
  sender TEXT NOT NULL,
  envelope_sender TEXT NOT NULL,
  reply_to TEXT,
  to_json TEXT NOT NULL DEFAULT '[]',
  cc_json TEXT NOT NULL DEFAULT '[]',
  bcc_json TEXT NOT NULL DEFAULT '[]',
  subject TEXT NOT NULL DEFAULT '',
  snippet TEXT NOT NULL DEFAULT '',
  body_key TEXT NOT NULL,
  source_key TEXT,
  message_id TEXT,
  client_request_id TEXT,
  received_at TEXT NOT NULL,
  raw_size INTEGER NOT NULL DEFAULT 0 CHECK (raw_size >= 0),
  recipient_count INTEGER NOT NULL DEFAULT 0 CHECK (recipient_count >= 0),
  attachment_count INTEGER NOT NULL DEFAULT 0 CHECK (attachment_count >= 0),
  is_read INTEGER NOT NULL DEFAULT 0 CHECK (is_read IN (0, 1)),
  is_deleted INTEGER NOT NULL DEFAULT 0 CHECK (is_deleted IN (0, 1)),
  deleted_at TEXT,
  delivery_status TEXT NOT NULL CHECK (
    delivery_status IN ('received', 'pending', 'accepted', 'failed', 'unknown')
  ),
  delivery_error TEXT,
  body_truncated INTEGER NOT NULL DEFAULT 0 CHECK (body_truncated IN (0, 1))
);

CREATE INDEX IF NOT EXISTS idx_messages_mailbox_direction_date
  ON messages(mailbox, is_deleted, direction, received_at DESC);

CREATE INDEX IF NOT EXISTS idx_messages_message_id
  ON messages(mailbox, message_id);

CREATE UNIQUE INDEX IF NOT EXISTS idx_messages_inbound_dedupe
  ON messages(mailbox, message_id)
  WHERE direction = 'inbound' AND message_id IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS idx_messages_outbound_idempotency
  ON messages(mailbox, client_request_id)
  WHERE direction = 'outbound' AND client_request_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_messages_outbound_rate
  ON messages(mailbox, direction, received_at, delivery_status);

CREATE INDEX IF NOT EXISTS idx_messages_inbound_mailbox_quota
  ON messages(mailbox, direction, received_at, raw_size);

CREATE INDEX IF NOT EXISTS idx_messages_inbound_sender_quota
  ON messages(envelope_sender, direction, received_at);

CREATE INDEX IF NOT EXISTS idx_messages_inbound_domain_quota
  ON messages(direction, received_at);

CREATE INDEX IF NOT EXISTS idx_messages_retention
  ON messages(deleted_at)
  WHERE is_deleted = 1;

-- Rate limits are enforced in src/inbound.ts and src/outbound.ts.
-- D1 remote query endpoint rejects CREATE TRIGGER statements in migrations.

CREATE TABLE IF NOT EXISTS attachments (
  id TEXT PRIMARY KEY,
  message_id TEXT NOT NULL,
  filename TEXT NOT NULL,
  mime_type TEXT NOT NULL DEFAULT 'application/octet-stream',
  byte_size INTEGER NOT NULL DEFAULT 0,
  object_key TEXT NOT NULL UNIQUE,
  content_id TEXT,
  disposition TEXT NOT NULL DEFAULT 'attachment',
  FOREIGN KEY (message_id) REFERENCES messages(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_attachments_message
  ON attachments(message_id);
