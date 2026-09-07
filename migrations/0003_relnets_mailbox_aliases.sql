PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS mailbox_aliases (
  address TEXT PRIMARY KEY COLLATE NOCASE,
  mailbox_id TEXT NOT NULL,
  created_at TEXT NOT NULL,
  FOREIGN KEY (mailbox_id) REFERENCES mailboxes(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_mailbox_aliases_mailbox
  ON mailbox_aliases(mailbox_id);

-- Multi-domain mode keeps existing mailbox addresses unchanged.
-- Aliases are created explicitly by application/admin flows instead of
-- rewriting relead.com.mx mailboxes into relnets.com during migration.
