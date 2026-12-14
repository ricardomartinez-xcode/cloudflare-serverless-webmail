-- Independent of the tenant signup migration on the OIDC branch.
CREATE TABLE IF NOT EXISTS mail_privacy (
  user_id TEXT PRIMARY KEY NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  profile TEXT NOT NULL CHECK (profile IN ('maximum', 'balanced', 'compatibility')),
  revision INTEGER NOT NULL CHECK (revision > 0)
);
