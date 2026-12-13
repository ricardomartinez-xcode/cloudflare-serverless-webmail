import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium } from "playwright";
import { checkRecovery } from "./synthetic-recovery.mjs";
import { unstable_dev } from "wrangler";

const config = "staging/wrangler.json";
const settings = JSON.parse(readFileSync(config, "utf8"));
assert.equal(settings.vars.MAIL_DOMAIN, "mailbox.test");
assert.equal(settings.vars.ENVIRONMENT, "development");
assert.ok(!settings.send_email && !settings.account_id && !settings.routes && !settings.triggers);
for (const resource of [...settings.d1_databases, ...settings.r2_buckets]) assert.equal(resource.remote, false);

const state = mkdtempSync(join(tmpdir(), "mail-synthetic-"));
let worker, browser;
try {
  const source = join(state, "source");
  const destination = join(state, "destination");
  for (const dir of [source, destination]) execFileSync(process.execPath, ["node_modules/wrangler/bin/wrangler.js", "d1", "migrations", "apply",
    "WEBMAIL_DB", "--local", "--config", config, "--persist-to", dir], {stdio:"pipe"});
  await checkRecovery(source, destination);
  worker = await unstable_dev("src/index.ts", {
    config, ip:"127.0.0.1", port:0, local:true, envFiles:[], persistTo:destination, logLevel:"error",
    experimental:{forceLocal:true,watch:false,disableDevRegistry:true,disableExperimentalWarning:true}
  });
  const origin = "http://127.0.0.1:" + worker.port;
  const health = await fetch(origin + "/health");
  assert.equal(health.status, 200);
  assert.deepEqual((await health.json()).mailDomains, ["mailbox.test"]);
  for (const path of ["/api/messages", "/api/messages/abc/inline/def", "/api/attachments/abc"]) {
    const response = await fetch(origin + path);
    assert.equal(response.status, 401, path);
    assert.match(response.headers.get("cache-control"), /no-store/);
  }
  browser = await chromium.launch({executablePath:process.env.CHROMIUM_PATH});
  for (const width of [390, 1280]) {
    const page = await browser.newPage({viewport:{width,height:844}, serviceWorkers:"block"});
    const errors = [];
    page.on("pageerror", err => errors.push(err.name));
    await page.route("**/*", route => {
      if (new URL(route.request().url()).origin === origin) return route.continue();
      errors.push("unexpected external request");
      return route.abort();
    });
    const response = await page.goto(origin, {waitUntil:"networkidle"});
    assert.equal(response.status(), 200);
    assert.match(response.headers()["content-security-policy"], /object-src 'none'/);
    await page.locator("#login-identifier").waitFor({timeout:8000});
    assert.ok(await page.evaluate(() => window.DOMPurify?.isSupported && typeof window.mailReader?.mount === "function"));
    assert.deepEqual(errors, []);
    await page.close();
  }
  console.log("Local staging OK: migrations, health, private API, login and reader assets at 390/1280");
} finally {
  await browser?.close();
  await worker?.stop();
  rmSync(state, {recursive:true,force:true});
}
