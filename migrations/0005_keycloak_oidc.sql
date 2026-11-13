-- OIDC authorization state is short-lived, single-use and browser-bound by a Secure/Lax cookie.
CREATE TABLE IF NOT EXISTS oidc_auth_requests (
  state_hash TEXT PRIMARY KEY,
  verifier TEXT NOT NULL,
  nonce TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL,
  consumed_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_oidc_auth_expiry ON oidc_auth_requests(expires_at);

-- The Keycloak subject is mapped to a pre-existing D1 user.
-- Global administrator roles and mailbox memberships remain in D1.
CREATE TABLE IF NOT EXISTS oidc_identities (
  issuer TEXT NOT NULL,
  subject TEXT NOT NULL,
  user_id TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL,
  PRIMARY KEY(issuer, subject),
  FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_oidc_identities_user ON oidc_identities(user_id);
