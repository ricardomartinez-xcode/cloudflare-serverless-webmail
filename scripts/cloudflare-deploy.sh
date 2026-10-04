#!/usr/bin/env bash
set -euo pipefail

probe=/tmp/webmail-r2-probe.txt
roundtrip=/tmp/webmail-r2-probe-roundtrip.txt
printf 'webmail-r2-migration-probe\n' > "$probe"

echo "Verifying Cloudflare Builds can write target R2..."
npx wrangler r2 object put "serverless-webmail-messages/__migration_probe" --file="$probe" --remote
npx wrangler r2 object get "serverless-webmail-messages/__migration_probe" --file="$roundtrip" --remote
cmp "$probe" "$roundtrip"
npx wrangler r2 object delete "serverless-webmail-messages/__migration_probe" --remote --force
rm -f "$probe" "$roundtrip"
echo "Target R2 write/read/delete verified."

npx wrangler deploy
