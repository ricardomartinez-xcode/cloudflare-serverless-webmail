import { cloudflareTest, readD1Migrations } from "@cloudflare/vitest-pool-workers";
import { defineConfig } from "vitest/config";
import path from "node:path";

export default defineConfig({
  plugins: [
    cloudflareTest(async () => ({
      wrangler: { configPath: "./wrangler.jsonc" },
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
