-- Opt-in native second factor. No session, message or password is migrated.
CREATE TABLE mail_passkeys (
  user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  credential_id TEXT NOT NULL UNIQUE,
  public_key TEXT NOT NULL,
  counter INTEGER NOT NULL CHECK(counter >= 0),
  rescue_hash TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE TABLE mail_challenges (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  purpose TEXT NOT NULL CHECK(purpose IN ('enroll','login','remove')),
  ticket_hash TEXT NOT NULL UNIQUE,
  challenge TEXT NOT NULL,
  session_id TEXT NOT NULL,
  credential_id TEXT NOT NULL,
  password_stamp TEXT NOT NULL,
  rescue_hash TEXT,
  expires_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, purpose)
);
CREATE TABLE mail_ai_usage (
  day TEXT NOT NULL,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  attempts INTEGER NOT NULL CHECK(attempts BETWEEN 1 AND 3),
  PRIMARY KEY(day,user_id)
);

-- A legacy Worker must fail closed on new sessions for enrolled users during rollback.
ALTER TABLE sessions ADD COLUMN verified_factor TEXT;
CREATE TRIGGER sessions_require_enrolled_factor BEFORE INSERT ON sessions
WHEN EXISTS (SELECT 1 FROM mail_passkeys WHERE user_id=NEW.user_id
             AND credential_id IS NOT NEW.verified_factor)
BEGIN
  SELECT RAISE(ABORT, 'Second factor required');
END;
