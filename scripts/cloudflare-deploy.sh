#!/usr/bin/env bash
set -euo pipefail

if [[ -f .migration-source ]]; then
  echo "Legacy D1 ordered-table migration requested."
  url="$(tr -d '\r\n' < .migration-source)"
  zip=/tmp/legacy-webmail-d1-tables.zip
  dir=/tmp/legacy-webmail-tables
  rm -rf "$dir"
  mkdir -p "$dir"

  curl --fail --silent --show-error --location --retry 3 "$url" -o "$zip"
  unzip -q "$zip" -d "$dir"
  count="$(find "$dir" -type f -name '*.sql' | wc -l | tr -d ' ')"
  test "$count" = "13"
  echo "Downloaded $count ordered table exports."

  echo "Resetting target application schema..."
  npx wrangler d1 execute WEBMAIL_DB --remote --command "
    PRAGMA defer_foreign_keys=on;
    DROP TABLE IF EXISTS attachments;
    DROP TABLE IF EXISTS messages;
    DROP TABLE IF EXISTS mailbox_members;
    DROP TABLE IF EXISTS sessions;
    DROP TABLE IF EXISTS recovery_tokens;
    DROP TABLE IF EXISTS recovery_codes;
    DROP TABLE IF EXISTS audit_logs;
    DROP TABLE IF EXISTS login_attempts;
    DROP TABLE IF EXISTS mailbox_provisioning;
    DROP TABLE IF EXISTS admin_operations;
    DROP TABLE IF EXISTS mailbox_aliases;
    DROP TABLE IF EXISTS mailboxes;
    DROP TABLE IF EXISTS users;
    DROP TABLE IF EXISTS d1_migrations;
  " --yes

  echo "Applying canonical schema migrations..."
  npx wrangler d1 migrations apply WEBMAIL_DB --remote

  echo "Removing migration seed data before historical import..."
  npx wrangler d1 execute WEBMAIL_DB --remote --command "
    PRAGMA defer_foreign_keys=on;
    DELETE FROM attachments;
    DELETE FROM messages;
    DELETE FROM mailbox_members;
    DELETE FROM sessions;
    DELETE FROM recovery_tokens;
    DELETE FROM recovery_codes;
    DELETE FROM audit_logs;
    DELETE FROM login_attempts;
    DELETE FROM mailbox_provisioning;
    DELETE FROM admin_operations;
    DELETE FROM mailbox_aliases;
    DELETE FROM mailboxes;
    DELETE FROM users;
  " --yes

  echo "Importing historical tables in dependency order..."
  while IFS= read -r file; do
    echo "Importing $(basename "$file")"
    npx wrangler d1 execute WEBMAIL_DB --remote --file="$file" --yes
  done < <(find "$dir" -type f -name '*.sql' | sort)

  echo "Verifying migrated row counts..."
  npx wrangler d1 execute WEBMAIL_DB --remote --command "
    SELECT
      (SELECT COUNT(*) FROM messages) AS messages,
      (SELECT COUNT(*) FROM attachments) AS attachments,
      (SELECT COUNT(*) FROM users) AS users,
      (SELECT COUNT(*) FROM mailboxes) AS mailboxes,
      (SELECT COUNT(*) FROM mailbox_members) AS mailbox_members,
      (SELECT COUNT(*) FROM sessions) AS sessions,
      (SELECT COUNT(*) FROM recovery_tokens) AS recovery_tokens,
      (SELECT COUNT(*) FROM audit_logs) AS audit_logs,
      (SELECT COUNT(*) FROM login_attempts) AS login_attempts,
      (SELECT COUNT(*) FROM mailbox_provisioning) AS mailbox_provisioning,
      (SELECT COUNT(*) FROM admin_operations) AS admin_operations,
      (SELECT COUNT(*) FROM mailbox_aliases) AS mailbox_aliases,
      (SELECT COUNT(*) FROM d1_migrations) AS migrations;
  " --json | tee /tmp/webmail-counts.json

  node - <<'NODE'
const fs = require("fs");
const raw = fs.readFileSync("/tmp/webmail-counts.json", "utf8");
const parsed = JSON.parse(raw);
const row = parsed?.[0]?.results?.[0] ?? parsed?.result?.[0]?.results?.[0] ?? {};
const expected = {
  messages:335,
  attachments:92,
  users:8,
  mailboxes:14,
  mailbox_members:39,
  sessions:31,
  recovery_tokens:6,
  audit_logs:182,
  login_attempts:37,
  mailbox_provisioning:14,
  admin_operations:2,
  mailbox_aliases:0,
  migrations:4
};
for (const [key, value] of Object.entries(expected)) {
  if (Number(row[key]) !== value) {
    console.error(`Count mismatch for ${key}: expected ${value}, got ${row[key]}`);
    process.exit(24);
  }
}
console.log("Historical D1 counts verified.");
NODE

  rm -rf "$zip" "$dir" /tmp/webmail-counts.json
fi

npx wrangler deploy
