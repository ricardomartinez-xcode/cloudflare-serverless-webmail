-- Independent import attempt counters; not tied to deletion of imported mail.
CREATE TABLE IF NOT EXISTS mail_import_budget (
  bucket TEXT PRIMARY KEY,
  day TEXT NOT NULL,
  attempts INTEGER NOT NULL CHECK(attempts BETWEEN 1 AND 40)
);
