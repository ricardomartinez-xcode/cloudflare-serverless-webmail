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

CREATE TRIGGER IF NOT EXISTS enforce_outbound_limits
BEFORE INSERT ON messages
WHEN NEW.direction = 'outbound' AND NEW.delivery_status = 'pending'
BEGIN
  SELECT CASE
    WHEN (
      SELECT COUNT(*) FROM messages
      WHERE mailbox = NEW.mailbox
        AND direction = 'outbound'
        AND delivery_status IN ('pending', 'accepted')
        AND received_at >= strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '-1 minute')
    ) >= 10 THEN RAISE(ABORT, 'outbound_minute_limit')
    WHEN COALESCE((
      SELECT SUM(recipient_count) FROM messages
      WHERE direction = 'outbound'
        AND delivery_status IN ('pending', 'accepted')
        AND received_at >= strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '-1 day')
    ), 0) + NEW.recipient_count > 180 THEN RAISE(ABORT, 'outbound_daily_limit')
  END;
END;

CREATE TRIGGER IF NOT EXISTS enforce_inbound_limits
BEFORE INSERT ON messages
WHEN NEW.direction = 'inbound' AND NEW.delivery_status = 'received'
BEGIN
  SELECT CASE
    WHEN (
      SELECT COUNT(*) FROM messages
      WHERE mailbox = NEW.mailbox
        AND direction = 'inbound'
        AND received_at >= strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '-1 hour')
    ) >= 100 THEN RAISE(ABORT, 'inbound_mailbox_hour_limit')
    WHEN (
      SELECT COUNT(*) FROM messages
      WHERE envelope_sender = NEW.envelope_sender
        AND direction = 'inbound'
        AND received_at >= strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '-1 hour')
    ) >= 25 THEN RAISE(ABORT, 'inbound_sender_hour_limit')
    WHEN (
      SELECT COUNT(*) FROM messages
      WHERE direction = 'inbound'
        AND received_at >= strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '-1 hour')
    ) >= 500 THEN RAISE(ABORT, 'inbound_domain_hour_limit')
    WHEN COALESCE((
      SELECT SUM(raw_size) FROM messages
      WHERE mailbox = NEW.mailbox
        AND direction = 'inbound'
        AND received_at >= strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '-1 day')
    ), 0) + NEW.raw_size > 268435456 THEN RAISE(ABORT, 'inbound_mailbox_day_bytes_limit')
  END;
END;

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
