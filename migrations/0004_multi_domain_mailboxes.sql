PRAGMA foreign_keys = ON;

-- Multi-domain mailboxes may legitimately share the same local part
-- (for example info@relnets.com and info@relead.com.mx).
-- Address uniqueness already guarantees mailbox identity.
DROP INDEX IF EXISTS idx_mailboxes_local_part_nocase;

CREATE INDEX IF NOT EXISTS idx_mailboxes_local_part_nocase
  ON mailboxes(local_part COLLATE NOCASE);

CREATE UNIQUE INDEX IF NOT EXISTS idx_mailboxes_address_nocase
  ON mailboxes(address COLLATE NOCASE);
