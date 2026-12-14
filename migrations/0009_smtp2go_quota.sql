-- Independent of message retention; no CREATE TRIGGER (remote D1 compatibility).
-- The single INSERT ... SELECT in reserveSmtp2go evaluates and reserves atomically.
CREATE TABLE smtp2go_attempts (
  message_id TEXT PRIMARY KEY NOT NULL,
  attempted_at INTEGER NOT NULL,
  recipient_count INTEGER NOT NULL,
  CONSTRAINT smtp2go_quota_guard CHECK (recipient_count BETWEEN 1 AND 100)
);
CREATE INDEX smtp2go_attempts_time ON smtp2go_attempts(attempted_at);
