import { testIndividual } from "./test-individual.mjs";
import { verifyPrivacyPanel } from "./test-privacy-ui.mjs";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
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
  const verifyRestoredMail = await checkRecovery(source, destination);
  worker = await unstable_dev("src/index.ts", {
    config, ip:"127.0.0.1", port:0, local:true, envFiles:[], persistTo:destination, logLevel:"error",
    vars:{AUTH_ENCRYPTION_KEY:randomBytes(32).toString("base64url"), AUTH_PASSWORD_ITERATIONS:"100000"},
    experimental:{forceLocal:true,watch:false,disableDevRegistry:true,disableExperimentalWarning:true}
  });
  const origin = "http://127.0.0.1:" + worker.port;
  const health = await fetch(origin + "/health");
  assert.equal(health.status, 200);
  assert.deepEqual((await health.json()).mailDomains, ["mailbox.test"]);
  for (const path of ["/api/account/sessions", "/api/preferences/privacy", "/api/messages", "/api/messages/abc/inline/def", "/api/attachments/abc"]) {
    const response = await fetch(origin + path);
    assert.equal(response.status, 401, path);
    assert.match(response.headers.get("cache-control"), /no-store/);
  }
  browser = await chromium.launch({executablePath:process.env.CHROMIUM_PATH});
  await verifyRestoredMail(origin,browser);
  for (const width of [390, 1280]) {
    await testIndividual(browser,origin,width);
    const page = await browser.newPage({viewport:{width,height:844}});
    const errors = [];
    page.on("pageerror", err => errors.push([err.name, err.stack?.match(/\.js:\d+:\d+/)?.[0]]));
    await page.route("**/*", route => {
      if (new URL(route.request().url()).origin === origin) return route.continue();
      errors.push("unexpected external request");
      return route.abort();
    });
    const response = await page.goto(origin, {waitUntil:"networkidle"});
    assert.equal(response.status(), 200);
    assert.match(response.headers()["cache-control"], /private, no-store, no-transform/);
    assert.match(response.headers()["content-security-policy"], /object-src 'none'/);
    await page.locator("#login-identifier").waitFor({timeout:8000});
    assert.ok(await page.evaluate(() => window.DOMPurify?.isSupported && typeof window.mailReader?.mount === "function"));
    await verifyPrivacyPanel(page, origin, width);
    const requested = [];
    await page.route(origin + "/api/attachments/*", route => {
      const id = route.request().url().split("/").pop();
      requested.push(id);
      if (id === "packed") return route.fulfill({contentType:"application/octet-stream",
        headers:{"x-attachment-container":"archive"},body:"demo"});
      if (id === "bad") return route.fulfill({status:415,json:{code:"attachment_blocked",error:"Tipo incoherente"}});
      return route.fulfill({contentType:"application/octet-stream",body:"demo"});
    });
    await page.evaluate(() => {
      const cards = document.createElement("section");
      for (const [id, name, blockedReason] of [
        ["blocked","document.pdf.exe","Doble extensión"], ["bad","image.png"], ["archive","file.zip"], ["ok","document.txt"], ["packed","other.bin"]
      ]) {
        cards.append(window.mailAttachments.card({id,name,blockedReason,size:4},document.createElement("span"),String));
      }
      // Keep the app mounted while the browser dispatches deferred dialog events.
      for (const child of document.body.children) child.hidden = true;
      cards.id = "synthetic-attachments";
      document.body.append(cards);
    });
    const cards = page.locator("#synthetic-attachments .attachment-link");
    assert.equal(await cards.nth(0).isDisabled(), true);
    await cards.nth(2).click(); // dismiss archive prompt
    assert.deepEqual(requested, []);
    await cards.nth(1).click();
    await page.getByText(/Tipo incoherente/).waitFor({timeout:5000});
    assert.equal(await cards.nth(1).isDisabled(), true);
    const [download] = await Promise.all([page.waitForEvent("download",{timeout:8000}),cards.nth(3).click()]);
    assert.equal(download.suggestedFilename(), "document.txt");
    assert.equal(readFileSync(await download.path(),"utf8"), "demo");
    await cards.nth(4).click();
    await page.getByText(/Descarga cancelada/).waitFor({timeout:5000});
    assert.deepEqual(requested, ["bad","ok","packed"]);
    assert.equal(page.context().serviceWorkers().length, 0);
    assert.deepEqual(errors, []);
    await page.close();
  }
  console.log("Local staging OK: migrations, health, private API, login and reader assets at 390/1280");
} finally {
  await browser?.close();
  await worker?.stop();
  rmSync(state, {recursive:true,force:true});
}
