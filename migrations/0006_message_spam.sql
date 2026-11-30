ALTER TABLE messages ADD COLUMN is_spam INTEGER NOT NULL DEFAULT 0 CHECK (is_spam IN (0,1));
CREATE INDEX IF NOT EXISTS idx_messages_mailbox_spam_date ON messages(mailbox_id,is_deleted,is_spam,direction,received_at DESC);
