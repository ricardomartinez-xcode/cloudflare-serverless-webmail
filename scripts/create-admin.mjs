import { createHash, randomBytes, randomUUID } from "node:crypto";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

function fail(message) {
  console.error(`Error: ${message}`);
  process.exit(1);
}

function parseArgs(argv) {
  const values = {};
  const flags = new Set();
  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index];
    if (argument === "--local" || argument === "--remote") {
      flags.add(argument.slice(2));
      continue;
    }
    if (!argument.startsWith("--") || !argv[index + 1] || argv[index + 1].startsWith("--")) {
      fail(`argumento no reconocido: ${argument}`);
    }
    values[argument.slice(2)] = argv[index + 1];
    index += 1;
  }
  return { values, flags };
}

function sql(value) {
  return `'${String(value).replaceAll("'", "''")}'`;
}

function sha256(value) {
  return createHash("sha256").update(value).digest("base64url");
}

const { values, flags } = parseArgs(process.argv.slice(2));
if (flags.has("local") === flags.has("remote")) {
  fail("indica exactamente uno de --local o --remote");
}

const login = String(values.login || "").trim().toLowerCase();
const email = String(values.email || "").trim().toLowerCase();
const displayName = String(values.name || login).trim();
if (!/^[a-z0-9][a-z0-9._-]{2,63}$/.test(login)) {
  fail("--login debe tener entre 3 y 64 caracteres ASCII válidos");
}
if (!/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(email) || email.length > 254) {
  fail("--email no es válido");
}
if (!displayName || displayName.length > 120) fail("--name debe tener entre 1 y 120 caracteres");

const userId = randomUUID();
const recoveryId = randomUUID();
const token = randomBytes(32).toString("base64url");
const tokenHash = sha256(token);
const now = new Date().toISOString();
const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();
const command = [
  `INSERT INTO users (id, login, email, display_name, global_role, status, must_change_password, created_at, updated_at) VALUES (${sql(userId)}, ${sql(login)}, ${sql(email)}, ${sql(displayName)}, 'admin', 'pending', 1, ${sql(now)}, ${sql(now)});`,
  `INSERT INTO recovery_tokens (id, user_id, token_hash, purpose, expires_at, created_at) VALUES (${sql(recoveryId)}, ${sql(userId)}, ${sql(tokenHash)}, 'initial_setup', ${sql(expiresAt)}, ${sql(now)});`
].join("\n");

const scope = flags.has("remote") ? "--remote" : "--local";
const wranglerCli = fileURLToPath(new URL("../node_modules/wrangler/bin/wrangler.js", import.meta.url));
const wranglerArgs = [wranglerCli, "d1", "execute", "WEBMAIL_DB", scope, "--command", command];
if (values["persist-to"]) wranglerArgs.push("--persist-to", values["persist-to"]);
const result = spawnSync(
  process.execPath,
  wranglerArgs,
  { cwd: process.cwd(), stdio: "inherit", shell: false }
);
if (result.error) fail(result.error.message);
if (result.status !== 0) process.exit(result.status || 1);

const defaultBase = flags.has("remote")
  ? "https://mail.relead.com.mx"
  : "http://localhost:8787";
let baseUrl;
try {
  baseUrl = new URL(values["base-url"] || defaultBase);
} catch {
  fail("--base-url debe ser una URL absoluta");
}
baseUrl.hash = `/setup?token=${encodeURIComponent(token)}`;

console.log("\nAdministrador pendiente creado.");
console.log(`Usuario: ${login}`);
console.log(`Correo: ${email}`);
console.log(`El enlace vence: ${expiresAt}`);
console.log(`Enlace de un solo uso: ${baseUrl.toString()}`);
console.log("Guárdalo de forma segura; el token no se puede recuperar de D1.");
