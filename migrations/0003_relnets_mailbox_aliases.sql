PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS mailbox_aliases (
  address TEXT PRIMARY KEY COLLATE NOCASE,
  mailbox_id TEXT NOT NULL,
  created_at TEXT NOT NULL,
  FOREIGN KEY (mailbox_id) REFERENCES mailboxes(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_mailbox_aliases_mailbox
  ON mailbox_aliases(mailbox_id);

INSERT OR IGNORE INTO mailbox_aliases (address, mailbox_id, created_at)
SELECT address, id, datetime('now')
FROM mailboxes
WHERE address IN (
  'alandavid@relead.com.mx',
  'aliciahernandez@relead.com.mx',
  'ricardomartinez@relead.com.mx'
);

UPDATE mailboxes
SET local_part = 'alandavid',
    address = 'alandavid@relnets.com',
    updated_at = datetime('now')
WHERE address = 'alandavid@relead.com.mx';

UPDATE mailboxes
SET local_part = 'aliciahernandez',
    address = 'aliciahernandez@relnets.com',
    updated_at = datetime('now')
WHERE address = 'aliciahernandez@relead.com.mx';

UPDATE mailboxes
SET local_part = 'ricardomh',
    address = 'ricardomh@relnets.com',
    updated_at = datetime('now')
WHERE address = 'ricardomartinez@relead.com.mx';
