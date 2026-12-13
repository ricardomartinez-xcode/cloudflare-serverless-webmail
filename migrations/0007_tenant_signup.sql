-- Additive, disabled by default; domain-bound OIDC signup.
ALTER TABLE oidc_auth_requests ADD COLUMN signup_address TEXT;
CREATE TABLE IF NOT EXISTS tenant_signups (
  user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  mailbox_id TEXT NOT NULL UNIQUE REFERENCES mailboxes(id) ON DELETE CASCADE,
  tenant_domain TEXT NOT NULL,
  verified_contact_hash TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS signup_rate_buckets (
  bucket TEXT PRIMARY KEY,
  attempts INTEGER NOT NULL CHECK(attempts >= 0),
  expires_at TEXT NOT NULL
);
