PRAGMA foreign_keys = ON;

-- Native identities. Passwords, session tokens, recovery tokens, and recovery
-- codes are never stored in plaintext.
CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  login TEXT NOT NULL COLLATE NOCASE,
  email TEXT NOT NULL COLLATE NOCASE,
  display_name TEXT NOT NULL DEFAULT '',
  password_hash TEXT,
  password_salt TEXT,
  password_algorithm TEXT NOT NULL DEFAULT 'PBKDF2-HMAC-SHA-256'
    CHECK (password_algorithm = 'PBKDF2-HMAC-SHA-256'),
  password_iterations INTEGER NOT NULL DEFAULT 310000 CHECK (password_iterations >= 100000),
  global_role TEXT NOT NULL DEFAULT 'user' CHECK (global_role IN ('admin', 'user')),
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'active', 'disabled', 'locked')),
  must_change_password INTEGER NOT NULL DEFAULT 1 CHECK (must_change_password IN (0, 1)),
  failed_login_count INTEGER NOT NULL DEFAULT 0 CHECK (failed_login_count >= 0),
  locked_until TEXT,
  last_login_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  disabled_at TEXT
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_users_login_nocase ON users(login COLLATE NOCASE);
CREATE UNIQUE INDEX IF NOT EXISTS idx_users_email_nocase ON users(email COLLATE NOCASE);
CREATE INDEX IF NOT EXISTS idx_users_status ON users(status, global_role);

CREATE TABLE IF NOT EXISTS mailboxes (
  id TEXT PRIMARY KEY,
  local_part TEXT NOT NULL COLLATE NOCASE,
  address TEXT NOT NULL COLLATE NOCASE,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'active', 'failed', 'disabled')),
  plus_addressing INTEGER NOT NULL DEFAULT 1 CHECK (plus_addressing IN (0, 1)),
  created_by_user_id TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  disabled_at TEXT,
  deleted_at TEXT,
  FOREIGN KEY (created_by_user_id) REFERENCES users(id) ON DELETE SET NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_mailboxes_local_part_nocase
  ON mailboxes(local_part COLLATE NOCASE);
CREATE UNIQUE INDEX IF NOT EXISTS idx_mailboxes_address_nocase
  ON mailboxes(address COLLATE NOCASE);
CREATE INDEX IF NOT EXISTS idx_mailboxes_status ON mailboxes(status, deleted_at);

CREATE TABLE IF NOT EXISTS mailbox_members (
  mailbox_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('owner', 'member', 'readonly')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (mailbox_id, user_id),
  FOREIGN KEY (mailbox_id) REFERENCES mailboxes(id) ON DELETE CASCADE,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_mailbox_members_user ON mailbox_members(user_id, mailbox_id);

CREATE TABLE IF NOT EXISTS sessions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  token_hash TEXT NOT NULL UNIQUE,
  csrf_token_hash TEXT NOT NULL,
  ip_hash TEXT NOT NULL,
  user_agent TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  last_seen_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  revoked_at TEXT,
  revocation_reason TEXT,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_sessions_user_active
  ON sessions(user_id, revoked_at, expires_at);
CREATE INDEX IF NOT EXISTS idx_sessions_token_active
  ON sessions(token_hash, revoked_at, expires_at);

CREATE TABLE IF NOT EXISTS recovery_tokens (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  token_hash TEXT NOT NULL UNIQUE,
  purpose TEXT NOT NULL CHECK (purpose IN ('initial_setup', 'password_reset', 'email_verification')),
  expires_at TEXT NOT NULL,
  used_at TEXT,
  revoked_at TEXT,
  consumed_by TEXT,
  created_at TEXT NOT NULL,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_recovery_tokens_user_purpose
  ON recovery_tokens(user_id, purpose, used_at, expires_at);

CREATE TABLE IF NOT EXISTS recovery_codes (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  code_hash TEXT NOT NULL UNIQUE,
  used_at TEXT,
  revoked_at TEXT,
  consumed_by TEXT,
  created_at TEXT NOT NULL,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_recovery_codes_user ON recovery_codes(user_id, used_at);

CREATE TABLE IF NOT EXISTS audit_logs (
  id TEXT PRIMARY KEY,
  actor_user_id TEXT,
  action TEXT NOT NULL,
  resource_type TEXT NOT NULL,
  resource_id TEXT,
  metadata_json TEXT NOT NULL DEFAULT '{}',
  ip_hash TEXT,
  created_at TEXT NOT NULL,
  FOREIGN KEY (actor_user_id) REFERENCES users(id) ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS idx_audit_logs_created ON audit_logs(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_audit_logs_actor ON audit_logs(actor_user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_audit_logs_resource
  ON audit_logs(resource_type, resource_id, created_at DESC);

CREATE TABLE IF NOT EXISTS login_attempts (
  id TEXT PRIMARY KEY,
  account_hash TEXT NOT NULL,
  ip_hash TEXT NOT NULL,
  outcome TEXT NOT NULL CHECK (outcome IN ('success', 'failed', 'blocked')),
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_login_attempts_account
  ON login_attempts(account_hash, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_login_attempts_ip
  ON login_attempts(ip_hash, created_at DESC);

CREATE TABLE IF NOT EXISTS mailbox_provisioning (
  id TEXT PRIMARY KEY,
  mailbox_id TEXT NOT NULL,
  provider TEXT NOT NULL DEFAULT 'cloudflare_email_routing',
  mode TEXT NOT NULL CHECK (mode IN ('catch_all', 'explicit_rules')),
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'active', 'failed', 'disabled')),
  external_rule_id TEXT,
  last_error TEXT,
  attempt_count INTEGER NOT NULL DEFAULT 0 CHECK (attempt_count >= 0),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  FOREIGN KEY (mailbox_id) REFERENCES mailboxes(id) ON DELETE CASCADE,
  UNIQUE (mailbox_id, provider)
);

CREATE INDEX IF NOT EXISTS idx_mailbox_provisioning_status
  ON mailbox_provisioning(status, mode, updated_at);

-- Stores only request/result references for idempotent multi-resource admin sagas.
CREATE TABLE IF NOT EXISTS admin_operations (
  id TEXT PRIMARY KEY,
  idempotency_key_hash TEXT NOT NULL UNIQUE,
  actor_user_id TEXT NOT NULL,
  operation TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('pending', 'completed', 'failed')),
  result_json TEXT NOT NULL DEFAULT '{}',
  last_error TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  FOREIGN KEY (actor_user_id) REFERENCES users(id) ON DELETE CASCADE
);

-- Preserve any mailboxes already represented by stored messages.
INSERT OR IGNORE INTO mailboxes
  (id, local_part, address, status, plus_addressing, created_at, updated_at)
SELECT
  lower(hex(randomblob(4)) || '-' || hex(randomblob(2)) || '-4' ||
    substr(hex(randomblob(2)), 2) || '-a' || substr(hex(randomblob(2)), 2) || '-' ||
    hex(randomblob(6))),
  substr(lower(mailbox), 1, instr(lower(mailbox), '@') - 1),
  lower(mailbox),
  'active',
  1,
  strftime('%Y-%m-%dT%H:%M:%fZ', 'now'),
  strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
FROM messages
WHERE instr(mailbox, '@') > 1
GROUP BY lower(mailbox);

-- Seed the allowlist that existed before native auth so catch-all mode remains
-- non-destructive when this migration is first applied.
INSERT OR IGNORE INTO mailboxes
  (id, local_part, address, status, plus_addressing, created_at, updated_at)
VALUES
  ('ae3c7a10-2de1-4aac-8a6e-7202130e6101', 'recalc', 'recalc@relead.com.mx', 'active', 1, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  ('ae3c7a10-2de1-4aac-8a6e-7202130e6102', 'ricardomartinez', 'ricardomartinez@relead.com.mx', 'active', 1, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  ('ae3c7a10-2de1-4aac-8a6e-7202130e6103', 'dam_rk', 'dam_rk@relead.com.mx', 'active', 1, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  ('ae3c7a10-2de1-4aac-8a6e-7202130e6104', 'mail', 'mail@relead.com.mx', 'active', 1, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));

INSERT OR IGNORE INTO mailbox_provisioning
  (id, mailbox_id, provider, mode, status, attempt_count, created_at, updated_at)
SELECT
  'provision-' || id,
  id,
  'cloudflare_email_routing',
  'catch_all',
  'active',
  1,
  strftime('%Y-%m-%dT%H:%M:%fZ', 'now'),
  strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
FROM mailboxes;

-- Keep the textual address for backward-compatible exports while making the
-- mailbox entity the primary relation for all new reads and writes.
ALTER TABLE messages ADD COLUMN mailbox_id TEXT REFERENCES mailboxes(id);

UPDATE messages
SET mailbox_id = (
  SELECT id FROM mailboxes
  WHERE mailboxes.address = messages.mailbox COLLATE NOCASE
  LIMIT 1
)
WHERE mailbox_id IS NULL;

CREATE INDEX IF NOT EXISTS idx_messages_mailbox_id_direction_date
  ON messages(mailbox_id, is_deleted, direction, received_at DESC);
