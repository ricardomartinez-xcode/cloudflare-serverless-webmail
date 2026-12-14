-- Shared mailbox flags. Moving to Trash or Spam preserves both for restoration.
ALTER TABLE messages ADD COLUMN is_archived INTEGER NOT NULL DEFAULT 0 CHECK(is_archived IN (0,1));
ALTER TABLE messages ADD COLUMN is_starred INTEGER NOT NULL DEFAULT 0 CHECK(is_starred IN (0,1));
CREATE INDEX idx_messages_archived ON messages(mailbox_id,received_at DESC,id DESC)
  WHERE is_archived=1 AND is_deleted=0 AND is_spam=0;
CREATE INDEX idx_messages_starred ON messages(mailbox_id,received_at DESC,id DESC)
  WHERE is_starred=1 AND is_deleted=0 AND is_spam=0;
