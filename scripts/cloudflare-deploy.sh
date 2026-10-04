#!/usr/bin/env bash
set -euo pipefail

if [[ -f .migration-source ]]; then
  echo "Legacy D1 migration requested."
  url="$(tr -d '\r\n' < .migration-source)"
  zip=/tmp/legacy-webmail-d1.zip
  sql=/tmp/legacy-webmail.sql
  curl --fail --silent --show-error --location --retry 3 "$url" -o "$zip"
  unzip -p "$zip" legacy-webmail.sql > "$sql"
  test -s "$sql"
  echo "Legacy dump downloaded: $(wc -c < "$sql") bytes"

  npx wrangler d1 execute WEBMAIL_DB --remote --command "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE '_cf_%' ORDER BY name;" --json > /tmp/webmail-pre.json
  if grep -q '"messages"' /tmp/webmail-pre.json; then
    echo "Target D1 already contains application schema; refusing duplicate import."
    exit 23
  fi

  npx wrangler d1 execute WEBMAIL_DB --remote --file="$sql" --yes
  npx wrangler d1 execute WEBMAIL_DB --remote --command "SELECT (SELECT COUNT(*) FROM messages) AS messages, (SELECT COUNT(*) FROM attachments) AS attachments, (SELECT COUNT(*) FROM users) AS users, (SELECT COUNT(*) FROM mailboxes) AS mailboxes;" --json
  rm -f "$zip" "$sql" /tmp/webmail-pre.json
fi

npx wrangler deploy
