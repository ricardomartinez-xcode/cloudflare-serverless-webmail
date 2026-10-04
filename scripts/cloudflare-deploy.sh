#!/usr/bin/env bash
set -euo pipefail

node scripts/migrate-r2.mjs
npx wrangler deploy
