-- Independent from message retention: deleting sent mail must not restore quota.
CREATE TABLE smtp2go_attempts (
  message_id TEXT PRIMARY KEY NOT NULL,
  attempted_at INTEGER NOT NULL,
  recipient_count INTEGER NOT NULL CHECK (recipient_count BETWEEN 1 AND 100)
);
CREATE INDEX smtp2go_attempts_time ON smtp2go_attempts(attempted_at);
CREATE TRIGGER smtp2go_quota_guard BEFORE INSERT ON smtp2go_attempts
BEGIN
  SELECT CASE WHEN NEW.attempted_at != CAST(strftime('%s','now') AS INTEGER)
    THEN RAISE(ABORT,'smtp2go_invalid_clock') END;
  SELECT CASE WHEN NEW.recipient_count + COALESCE(
    (SELECT SUM(recipient_count) FROM smtp2go_attempts
      WHERE attempted_at >= NEW.attempted_at - 86400), 0) > 180
    THEN RAISE(ABORT,'smtp2go_daily_quota') END;
  SELECT CASE WHEN NEW.recipient_count + COALESCE(
    (SELECT SUM(recipient_count) FROM smtp2go_attempts
      WHERE attempted_at >= NEW.attempted_at - 2678400), 0) > 900
    THEN RAISE(ABORT,'smtp2go_monthly_quota') END;
END;
