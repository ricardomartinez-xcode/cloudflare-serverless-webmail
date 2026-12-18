import { cloudflareTest, readD1Migrations } from "@cloudflare/vitest-pool-workers";
import { defineConfig } from "vitest/config";
import path from "node:path";

import { mkdirSync, readFileSync, writeFileSync } from "node:fs";

// No remote AI binding or live provider selection in the emulator.
const config = JSON.parse(readFileSync("wrangler.jsonc","utf8"));
delete config.ai;
delete config.account_id;
config.vars.MAIL_SUMMARY_ENABLED = "false";
config.vars.SMTP2GO_ENABLED = "false";
config.main = path.resolve(config.main);
config.assets.directory = path.resolve(config.assets.directory);
for (const db of config.d1_databases) db.migrations_dir = path.resolve(db.migrations_dir);
mkdirSync(".wrangler",{recursive:true});
writeFileSync(".wrangler/vitest.json", JSON.stringify(config));

export default defineConfig({
  plugins: [
    cloudflareTest(async () => ({
      wrangler: { configPath: "./.wrangler/vitest.json" },
      miniflare: {
        bindings: {
          AUTH_ENCRYPTION_KEY: "test-only-authentication-key-32-characters-minimum",
          AUTH_PASSWORD_ITERATIONS: "100000",
          TEST_MIGRATIONS: await readD1Migrations(path.join(import.meta.dirname, "migrations"))
        }
      }
    }))
  ],
  test: {
    setupFiles: ["./test/apply-migrations.ts"],
    testTimeout: 20_000
  }
});
