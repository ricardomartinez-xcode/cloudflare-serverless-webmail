-- Operational state only. No message contents, credentials or URLs.
CREATE TABLE IF NOT EXISTS mail_engine_probes (
  id INTEGER PRIMARY KEY CHECK(id=1),
  attempted_at INTEGER NOT NULL,
  completed_at INTEGER,
  status TEXT NOT NULL CHECK(status IN ('running','ok','failed')),
  health_status INTEGER,
  clean_status INTEGER,
  infected_status INTEGER
);
CREATE TABLE IF NOT EXISTS mail_engine_scans (
  attachment_id TEXT PRIMARY KEY REFERENCES attachments(id) ON DELETE CASCADE,
  digest TEXT NOT NULL CHECK(length(digest)=64),
  state TEXT NOT NULL CHECK(state IN ('pending','scanning','clean','infected')),
  updated_at INTEGER NOT NULL,
  retry_at INTEGER NOT NULL,
  lease TEXT,
  lease_until INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS mail_engine_scans_retry ON mail_engine_scans(state,retry_at);
CREATE TABLE IF NOT EXISTS mail_engine_budget (
  day TEXT PRIMARY KEY,
  attempts INTEGER NOT NULL CHECK(attempts BETWEEN 0 AND 60),
  bytes INTEGER NOT NULL CHECK(bytes BETWEEN 0 AND 125829120)
);
