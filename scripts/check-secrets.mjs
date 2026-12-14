import { readFileSync, readdirSync, statSync } from "node:fs";
import { extname, join, relative } from "node:path";

const root = process.cwd();
const excluded = new Set([".git", ".wrangler", "node_modules", "dist", "coverage"]);
const textExtensions = new Set([
  ".css", ".d.ts", ".html", ".js", ".json", ".jsonc", ".md", ".mjs", ".py", ".sql", ".svg", ".ts", ".txt", ".yml", ".yaml", ""
]);
const assignments = [
  "AUTH_ENCRYPTION_KEY",
  "TURNSTILE_SECRET_KEY",
  "CLOUDFLARE_EMAIL_ROUTING_TOKEN",
  "CLOUDFLARE_API_TOKEN"
];
const findings = [];

function walk(directory) {
  for (const name of readdirSync(directory)) {
    if (excluded.has(name)) continue;
    const path = join(directory, name);
    const stats = statSync(path);
    if (stats.isDirectory()) {
      walk(path);
      continue;
    }
    if (!textExtensions.has(extname(name).toLowerCase()) || stats.size > 2_000_000) continue;
    const text = readFileSync(path, "utf8");
    if (/-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/.test(text)) {
      findings.push(`${relative(root, path)}: private key material`);
    }
    for (const secret of assignments) {
      const pattern = new RegExp(`(?:^|\\n)\\s*${secret}\\s*=\\s*([^\\r\\n#]*)`, "g");
      for (const match of text.matchAll(pattern)) {
        const value = match[1].trim().replace(/^['"]|['"]$/g, "");
        if (!value || /^(?:replace|example|changeme|<|\$\{)/i.test(value)) continue;
        findings.push(`${relative(root, path)}: non-placeholder ${secret}`);
      }
    }
  }
}

walk(root);
if (findings.length) {
  console.error("Potential committed secrets detected:\n" + findings.map((item) => `- ${item}`).join("\n"));
  process.exit(1);
}
console.log("No committed secret values detected.");
