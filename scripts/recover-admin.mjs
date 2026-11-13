#!/usr/bin/env node
/**
 * Operator-only recovery of an existing, active D1 administrator.
 * Requires explicitly authenticated Wrangler access to the Cloudflare account.
 * Does not bypass the public login API, create users, or grant new roles.
 */
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

function fail(message) {
  console.error(`Error: ${message}`);
  process.exit(1);
}

const argv = process.argv.slice(2);
const help = argv.includes("--help");
if (help) {
  console.log("Uso: npm run admin:recover -- --remote --email ricardomtz@relnets.com --confirm ricardomtz@relnets.com");
  console.log("Emite un enlace de configuración de un solo uso válido durante 15 minutos.");
  console.log("Se requiere acceso administrativo a Cloudflare y la base D1 WEBMAIL_DB.");
  process.exit(0);
}

function option(name) {
  const i = argv.indexOf(name);
  return i === -1 ? "" : argv[i + 1] || "";
}
const email = option("--email").trim().toLowerCase();
const confirmation = option("--confirm").trim().toLowerCase();
const remote = argv.includes("--remote");
const local = argv.includes("--local");
if (remote === local) fail("selecciona exactamente --remote o --local");
if (!/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(email) || email.length > 254)
  fail("--email inválido");
if (confirmation !== email) fail("confirma la misma dirección con --confirm");
if (argv.some((arg) => !["--email","--confirm","--local","--remote",email].includes(arg)))
  fail("argumentos adicionales no reconocidos");

const cli = fileURLToPath(new URL("../node_modules/wrangler/bin/wrangler.js", import.meta.url));
const scope = remote ? "--remote" : "--local";
function quote(value) {
  return "'" + String(value).replaceAll("'", "''") + "'";
}

function query(sql) {
  const run = spawnSync(process.execPath, [
    cli, "d1", "execute", "WEBMAIL_DB", scope, "--json", "--command", sql
  ], { cwd: process.cwd(), encoding: "utf8", shell: false, maxBuffer: 8 * 1024 * 1024 });
  if (run.error) fail(run.error.message);
  if (run.status !== 0) fail("La operación de D1 falló. " + (run.stderr || "").slice(0, 400));
  let result;
  try {
    result = JSON.parse(run.stdout);
  } catch {
    fail("Wrangler no devolvió una respuesta JSON legible");
  }
  const first = Array.isArray(result) ? result[0] : result?.result?.[0] || result;
  if (!first || first.success === false) fail("D1 no confirmó la operación");
  return first;
}

// Require a single pre-existing active admin with a verified operator-provided address.
const read = query(
  `SELECT id, email, login, global_role, status FROM users
   WHERE email = ${quote(email)} COLLATE NOCASE LIMIT 2;`
);
const matching = read.results || [];
if (matching.length !== 1 || matching[0].status !== "active" || matching[0].global_role !== "admin")
  fail("La cuenta indicada no es un administrador activo: no se emitió ningún token");

const token = randomBytes(32).toString("base64url");
const tokenHash = createHash("sha256").update(token).digest("base64url");
const recoveryId = randomUUID();
const timestamp = new Date().toISOString();
const expiration = new Date(Date.now() + 15 * 60 * 1000).toISOString();

// The stored value is only a SHA-256 hash. No email-delivered token is needed.
const inserted = query(
  `INSERT INTO recovery_tokens
    (id, user_id, token_hash, purpose, expires_at, created_at)
    SELECT ${quote(recoveryId)}, id, ${quote(tokenHash)}, 'password_reset',
           ${quote(expiration)}, ${quote(timestamp)}
    FROM users
    WHERE id = ${quote(matching[0].id)} AND status = 'active' AND global_role = 'admin';`
);
if (inserted.meta?.changes !== 1) fail("No se confirmó la inserción del token de recuperación");

// Audit this privileged action without recording the token or its hash.
try {
  query(
    `INSERT INTO audit_logs(id, actor_user_id, action, resource_type, resource_id,
       metadata_json, created_at)
     VALUES (${quote(randomUUID())}, NULL, 'auth.operator_recovery_requested', 'user',
       ${quote(matching[0].id)}, ${quote(JSON.stringify({ email, method: "wrangler", expiresAt: expiration }))},
       ${quote(timestamp)});`
  );
} catch {
  console.error("Advertencia: no se pudo confirmar el registro de auditoría adicional.");
}

const link = `${remote ? "https://mail.relnets.com" : "http://localhost:8787"}/#/setup?token=${encodeURIComponent(token)}`;
console.log("Cuenta:", email);
console.log("Expira:", expiration);
console.log("Enlace de un solo uso (NO compartir):", link);
console.log("El enlace deja de funcionar al establecer la nueva contraseña.");
