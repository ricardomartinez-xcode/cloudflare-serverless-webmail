CREATE TABLE IF NOT EXISTS mail_proxy_budget (
  bucket TEXT PRIMARY KEY,
  day TEXT NOT NULL,
  attempts INTEGER NOT NULL CHECK(attempts BETWEEN 0 AND 60)
);

CREATE TABLE IF NOT EXISTS mail_smtp2go_probe (
  id INTEGER PRIMARY KEY CHECK(id=1),
  attempted_at INTEGER NOT NULL
);
