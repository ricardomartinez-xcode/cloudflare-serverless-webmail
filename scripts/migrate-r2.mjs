import { readFile } from "node:fs/promises";
import { createHash } from "node:crypto";

const SOURCE = "https://webmail-r2-migration-source.ricardomartinez.workers.dev";
const ACCOUNT = "e8cee5957315e28c1b4e4b2410c5fbcc";
const BUCKET = "serverless-webmail-messages";
const apiToken = process.env.CLOUDFLARE_API_TOKEN;
const sourceToken = (await readFile(".r2-migration-token", "utf8")).trim();

if (!apiToken) throw new Error("CLOUDFLARE_API_TOKEN is unavailable in Workers Build");
if (!sourceToken) throw new Error("R2 migration source token is empty");

async function sourceManifest() {
  const objects = [];
  let cursor = "";
  do {
    const u = new URL(SOURCE + "/manifest");
    if (cursor) u.searchParams.set("cursor", cursor);
    const r = await fetch(u, { headers: { authorization: `Bearer ${sourceToken}` } });
    if (!r.ok) throw new Error(`Source manifest failed: ${r.status}`);
    const page = await r.json();
    objects.push(...(page.objects || []));
    cursor = page.truncated && page.cursor ? page.cursor : "";
  } while (cursor);
  return objects;
}

async function targetManifest() {
  const objects = [];
  let cursor = "";
  do {
    const u = new URL(`https://api.cloudflare.com/client/v4/accounts/${ACCOUNT}/r2/buckets/${BUCKET}/objects`);
    u.searchParams.set("per_page", "1000");
    if (cursor) u.searchParams.set("cursor", cursor);
    const r = await fetch(u, { headers: { authorization: `Bearer ${apiToken}` } });
    if (!r.ok) throw new Error(`Target list failed: ${r.status} ${await r.text()}`);
    const page = await r.json();
    if (!page.success) throw new Error(`Target list API failure: ${JSON.stringify(page.errors || [])}`);
    objects.push(...(page.result || []));
    cursor = page.result_info?.is_truncated && page.result_info?.cursor ? page.result_info.cursor : "";
  } while (cursor);
  return objects;
}

function summary(objects) {
  const rows = objects.map(o => `${o.key}\t${Number(o.size || 0)}`).sort();
  const digest = createHash("sha256").update(rows.join("\n") + (rows.length ? "\n" : "")).digest("hex");
  return {
    count: objects.length,
    bytes: objects.reduce((s,o)=>s+Number(o.size||0),0),
    digest
  };
}

async function copyOne(obj) {
  const src = new URL(SOURCE + "/object");
  src.searchParams.set("key", obj.key);
  const sourceRes = await fetch(src, { headers: { authorization: `Bearer ${sourceToken}` } });
  if (!sourceRes.ok) throw new Error(`Source GET failed ${sourceRes.status} for key hash ${createHash("sha256").update(obj.key).digest("hex")}`);
  const data = new Uint8Array(await sourceRes.arrayBuffer());
  if (data.byteLength !== Number(obj.size || 0)) throw new Error(`Source size mismatch for ${obj.key}`);

  const targetUrl = `https://api.cloudflare.com/client/v4/accounts/${ACCOUNT}/r2/buckets/${BUCKET}/objects/${encodeURIComponent(obj.key)}`;
  const headers = { authorization: `Bearer ${apiToken}` };
  const m = obj.httpMetadata || {};
  if (m.contentType) headers["content-type"] = m.contentType;
  if (m.contentDisposition) headers["content-disposition"] = m.contentDisposition;
  if (m.contentEncoding) headers["content-encoding"] = m.contentEncoding;
  if (m.contentLanguage) headers["content-language"] = m.contentLanguage;
  if (m.cacheControl) headers["cache-control"] = m.cacheControl;
  if (m.cacheExpiry) headers["expires"] = m.cacheExpiry;
  const upload = await fetch(targetUrl, { method: "PUT", headers, body: data });
  const txt = await upload.text();
  if (!upload.ok) throw new Error(`Target PUT failed ${upload.status} for key hash ${createHash("sha256").update(obj.key).digest("hex")}: ${txt.slice(0,300)}`);
  try {
    const parsed = JSON.parse(txt);
    if (parsed.success === false) throw new Error(`Target API rejected upload: ${JSON.stringify(parsed.errors || [])}`);
  } catch (e) {
    if (e instanceof SyntaxError) {} else throw e;
  }
}

async function pool(items, limit) {
  let next = 0;
  let done = 0;
  const workers = Array.from({length: limit}, async () => {
    while (true) {
      const i = next++;
      if (i >= items.length) return;
      await copyOne(items[i]);
      done++;
      if (done % 50 === 0 || done === items.length) console.log(`R2 migrated ${done}/${items.length}`);
    }
  });
  await Promise.all(workers);
}

const source = await sourceManifest();
const sourceSummary = summary(source);
console.log("Source R2 summary", sourceSummary);
if (sourceSummary.count !== 761 || sourceSummary.bytes !== 21581033) {
  throw new Error(`Unexpected source R2 summary: ${JSON.stringify(sourceSummary)}`);
}

const before = await targetManifest();
const beforeSummary = summary(before);
console.log("Target R2 before", beforeSummary);

if (beforeSummary.count !== sourceSummary.count || beforeSummary.digest !== sourceSummary.digest) {
  await pool(source, 12);
}

const after = await targetManifest();
const afterSummary = summary(after);
console.log("Target R2 after", afterSummary);
if (afterSummary.count !== sourceSummary.count || afterSummary.bytes !== sourceSummary.bytes || afterSummary.digest !== sourceSummary.digest) {
  throw new Error(`Target R2 verification failed: source=${JSON.stringify(sourceSummary)} target=${JSON.stringify(afterSummary)}`);
}
console.log("R2 migration verified.");
