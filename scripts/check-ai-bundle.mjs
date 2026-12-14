// Validate the optional Workers AI binding without deploying it or contacting the model.
import { execFileSync } from "node:child_process";
import { readFileSync, mkdtempSync, writeFileSync, rmSync, mkdirSync } from "node:fs";
import { join, resolve } from "node:path";
import assert from "node:assert/strict";

const config = JSON.parse(readFileSync("wrangler.jsonc","utf8"));
assert.equal(config.name, "webmail-relnets");
assert.ok(!config.ai && config.vars.MAIL_SUMMARY_ENABLED !== "true");
config.ai = {binding:"AI",remote:true};
config.vars.MAIL_SUMMARY_ENABLED = "true";
config.main = resolve(config.main);
config.assets.directory = resolve(config.assets.directory);
for (const db of config.d1_databases) db.migrations_dir = resolve(db.migrations_dir);
mkdirSync(".wrangler",{recursive:true});
const dir = mkdtempSync(".wrangler/check-ai-");
try {
  const path = join(dir,"wrangler.json");
  writeFileSync(path,JSON.stringify(config));
  const result = execFileSync(process.execPath,["node_modules/wrangler/bin/wrangler.js",
    "deploy","--dry-run","--config",path],{encoding:"utf8",env:{...process.env,WRANGLER_SEND_METRICS:"false"}});
  assert.ok(result.includes("env.AI") && result.includes("env.MAIL_SUMMARY_ENABLED"));
  console.log("Optional AI binding dry-run OK. No inference.");
} finally { rmSync(dir,{recursive:true,force:true}); }
