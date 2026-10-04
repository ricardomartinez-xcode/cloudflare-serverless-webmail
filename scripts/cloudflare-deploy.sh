#!/usr/bin/env bash
set -euo pipefail

if [[ -f .migration-source ]]; then
  echo "Legacy D1 data migration requested."
  url="$(tr -d '\r\n' < .migration-source)"
  zip=/tmp/legacy-webmail-d1-data.zip
  data=/tmp/legacy-webmail-data.sql
  import=/tmp/legacy-webmail-import.sql

  curl --fail --silent --show-error --location --retry 3 "$url" -o "$zip"
  unzip -p "$zip" legacy-webmail-data.sql > "$data"
  test -s "$data"
  echo "Legacy data dump downloaded: $(wc -c < "$data") bytes"

  echo "Applying canonical schema migrations..."
  npx wrangler d1 migrations apply WEBMAIL_DB --remote

  echo "Resetting migration seed rows before historical import..."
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
    DELETE FROM d1_migrations;
  " --yes

  {
    echo "PRAGMA defer_foreign_keys=on;"
    cat "$data"
  } > "$import"

  echo "Importing historical data..."
  npx wrangler d1 execute WEBMAIL_DB --remote --file="$import" --yes

  echo "Verifying migrated row counts..."
  npx wrangler d1 execute WEBMAIL_DB --remote --command "
    SELECT
      (SELECT COUNT(*) FROM messages) AS messages,
      (SELECT COUNT(*) FROM attachments) AS attachments,
      (SELECT COUNT(*) FROM users) AS users,
      (SELECT COUNT(*) FROM mailboxes) AS mailboxes,
      (SELECT COUNT(*) FROM mailbox_members) AS mailbox_members,
      (SELECT COUNT(*) FROM d1_migrations) AS migrations;
  " --json | tee /tmp/webmail-counts.json

  node - <<'NODE'
const fs = require("fs");
const raw = fs.readFileSync("/tmp/webmail-counts.json", "utf8");
const parsed = JSON.parse(raw);
const row = parsed?.[0]?.results?.[0] ?? parsed?.result?.[0]?.results?.[0] ?? {};
const expected = {messages:335, attachments:92, users:8, mailboxes:14, mailbox_members:39, migrations:4};
for (const [key, value] of Object.entries(expected)) {
  if (Number(row[key]) !== value) {
    console.error(`Count mismatch for ${key}: expected ${value}, got ${row[key]}`);
    process.exit(24);
  }
}
console.log("Historical D1 counts verified.");
NODE

  rm -f "$zip" "$data" "$import" /tmp/webmail-counts.json
fi

npx wrangler deploy
