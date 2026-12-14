import assert from "node:assert/strict";
import fs from "node:fs";

const read = path => fs.readFileSync(path, "utf8");
assert.equal(read("public/purify.min.js"), read("node_modules/dompurify/dist/purify.min.js"));
assert.equal(read("public/openpgp-6.3.3.mjs"), read("node_modules/openpgp/dist/openpgp.min.mjs"));
const app = read("public/app.js");
assert.ok(app.includes("window.mailReader.mount"));
assert.ok(!app.includes(".srcdoc"));
assert.ok(app.includes("Ver versión de texto"));
const reader = read("public/reader.js");
for (const control of ['frame.setAttribute("sandbox", "")', "DOMPurify.sanitize", "default-src 'none'",
  "script-src 'none'", "object-src 'none'", "form-action 'none'", "reader.documentFor(false)"]) {
  assert.ok(reader.includes(control), control);
}
assert.ok(read("src/index.ts").includes("script-src 'self' https://challenges.cloudflare.com"));
console.log("Email reader policy: OK");
