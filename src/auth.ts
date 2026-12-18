import { mailDomains } from "./domains";
import { beginFactor, findKey, finishFactor } from "./passkeys";
import type { Principal, PrincipalMailbox, SessionRow, UserRow } from "./types";
import {
  base64UrlToBytes,
  constantTimeEqual,
  generateRecoveryCodes,
  hashPassword,
  hashRecoveryCode,
  keyedHash,
  passwordNeedsRehash,
  randomToken,
  sha256,
  validateNewPassword,
  verifyPassword
} from "./security";
import { HttpError, checkSameOrigin, isValidAddress, json, normalizeAddress, positiveInteger } from "./utils";

export const SESSION_COOKIE = "__Host-webmail_session";
const AUTH_BODY_LIMIT = 16 * 1024;
const LAST_SEEN_WRITE_SECONDS = 300;
const LOGIN_ERROR = "Credenciales inválidas o cuenta temporalmente bloqueada";
const DUMMY_SALT = "AAAAAAAAAAAAAAAAAAAAAA";
const DUMMY_HASH = "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";

interface JoinedSessionUser extends UserRow {
  session_id: string;
  token_hash: string;
  csrf_token_hash: string;
  ip_hash: string;
  user_agent: string;
  session_created_at: string;
  last_seen_at: string;
  expires_at: string;
  revoked_at: string | null;
  revocation_reason: string | null;
}

interface CreatedSession {
  id: string;
  token: string;
  csrfToken: string;
  expiresAt: string;
  ipHash: string;
}

interface LoginBody {
  domain?: unknown;
  identifier?: unknown;
  password?: unknown;
  turnstileToken?: unknown;
}

function isoNow(): string {
  return new Date().toISOString();
}

function authSecret(env: Env): string {
  const secret = env.AUTH_ENCRYPTION_KEY?.trim() || "";
  if (secret.length < 32) {
    throw new HttpError(503, "Authentication is not configured", "auth_misconfigured");
  }
  return secret;
}

export function passwordIterations(env: Env): number {
  return Math.max(100_000, Math.min(1_000_000, positiveInteger(env.AUTH_PASSWORD_ITERATIONS, 310_000)));
}

function sessionTtl(env: Env): number {
  return Math.max(900, Math.min(2_592_000, positiveInteger(env.AUTH_SESSION_TTL_SECONDS, 604_800)));
}

export function idleTtl(env: Env): number {
  return Math.max(300, Math.min(sessionTtl(env), positiveInteger(env.AUTH_IDLE_TTL_SECONDS, 86_400)));
}

function maxSessions(env: Env): number {
  return Math.max(1, Math.min(20, positiveInteger(env.AUTH_MAX_SESSIONS, 5)));
}

function setupTokenTtl(env: Env): number {
  return Math.max(900, Math.min(604_800, positiveInteger(env.AUTH_SETUP_TOKEN_TTL_SECONDS, 86_400)));
}

function parseCookies(request: Request): Map<string, string> {
  const cookies = new Map<string, string>();
  for (const part of (request.headers.get("cookie") || "").split(";")) {
    const separator = part.indexOf("=");
    if (separator < 1) continue;
    const name = part.slice(0, separator).trim();
    const value = part.slice(separator + 1).trim();
    if (name && !cookies.has(name)) cookies.set(name, value);
  }
  return cookies;
}

function sessionToken(request: Request): string | null {
  const token = parseCookies(request).get(SESSION_COOKIE) || "";
  return /^[A-Za-z0-9_-]{43}$/.test(token) ? token : null;
}

export function buildSessionCookie(token: string, expiresAt: string, maxAgeSeconds: number): string {
  return [
    `${SESSION_COOKIE}=${token}`,
    "Path=/",
    "Secure",
    "HttpOnly",
    "SameSite=Strict",
    `Max-Age=${Math.max(0, Math.floor(maxAgeSeconds))}`,
    `Expires=${new Date(expiresAt).toUTCString()}`
  ].join("; ");
}

export function clearSessionCookie(): string {
  return `${SESSION_COOKIE}=; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=0; Expires=Thu, 01 Jan 1970 00:00:00 GMT`;
}

function jsonWithCookie(data: unknown, status: number, cookie?: string): Response {
  const response = json(data, status);
  if (!cookie) return response;
  const headers = new Headers(response.headers);
  headers.append("set-cookie", cookie);
  return new Response(response.body, { status: response.status, headers });
}

function requireOrigin(request: Request): void {
  if (!checkSameOrigin(request)) {
    throw new HttpError(403, "Cross-origin request rejected", "origin_rejected");
  }
}

export async function readJsonObject<T extends object>(request: Request): Promise<T> {
  const contentType = request.headers.get("content-type") || "";
  if (!/^application\/json(?:\s*;|$)/i.test(contentType)) {
    throw new HttpError(415, "Content-Type must be application/json", "unsupported_media_type");
  }
  const length = Number(request.headers.get("content-length") || 0);
  if (Number.isFinite(length) && length > AUTH_BODY_LIMIT) {
    throw new HttpError(413, "Request body is too large", "request_too_large");
  }
  const text = await request.text();
  if (new TextEncoder().encode(text).byteLength > AUTH_BODY_LIMIT) {
    throw new HttpError(413, "Request body is too large", "request_too_large");
  }
  try {
    const parsed: unknown = JSON.parse(text || "{}");
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("not object");
    return parsed as T;
  } catch {
    throw new HttpError(400, "Invalid JSON body", "invalid_json");
  }
}

function safeMetadata(value: Record<string, unknown>): string {
  const forbidden = /password|token|secret|authorization|body|content|attachment/i;
  const clean: Record<string, string | number | boolean | null> = {};
  for (const [key, item] of Object.entries(value).slice(0, 20)) {
    if (forbidden.test(key)) continue;
    if (item === null || ["string", "number", "boolean"].includes(typeof item)) {
      clean[key] = typeof item === "string" ? item.slice(0, 500) : item as number | boolean | null;
    }
  }
  return JSON.stringify(clean);
}

export async function securityIdentifier(
  env: Env,
  purpose: "ip" | "account" | "idempotency",
  value: string
): Promise<string> {
  return keyedHash(authSecret(env), purpose, value.trim().toLowerCase());
}

export async function requestIpHash(request: Request, env: Env): Promise<string> {
  const ip = request.headers.get("cf-connecting-ip")?.trim() || "local-or-unknown";
  return securityIdentifier(env, "ip", ip);
}

export async function writeAudit(
  env: Env,
  actorUserId: string | null,
  action: string,
  resourceType: string,
  resourceId: string | null,
  metadata: Record<string, unknown>,
  ipHash: string | null
): Promise<void> {
  await env.WEBMAIL_DB.prepare(
    `INSERT INTO audit_logs
      (id, actor_user_id, action, resource_type, resource_id, metadata_json, ip_hash, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
  ).bind(
    crypto.randomUUID(),
    actorUserId,
    action.slice(0, 100),
    resourceType.slice(0, 80),
    resourceId,
    safeMetadata(metadata),
    ipHash,
    isoNow()
  ).run();
}

async function csrfForSessionToken(token: string): Promise<string> {
  return keyedHash(token, "csrf", "webmail-csrf-v1");
}

async function createSession(request: Request, env: Env, userId: string, factor = "", password: string|null = null, oidc?: {issuer:string;subject:string}): Promise<CreatedSession> {
  const id = crypto.randomUUID();
  const token = randomToken();
  const tokenHash = await sha256(token);
  const csrfToken = await csrfForSessionToken(token);
  const csrfHash = await sha256(csrfToken);
  const ipHash = await requestIpHash(request, env);
  const now = isoNow();
  const ttl = sessionTtl(env);
  const expiresAt = new Date(Date.now() + ttl * 1000).toISOString();
  const userAgent = (request.headers.get("user-agent") || "").slice(0, 300);
  const previousToken = sessionToken(request);
  const statements: D1PreparedStatement[] = [];
  if (previousToken) {
    statements.push(
      env.WEBMAIL_DB.prepare(
        "UPDATE sessions SET revoked_at = ?, revocation_reason = 'rotated' WHERE token_hash = ? AND revoked_at IS NULL"
      ).bind(now, await sha256(previousToken))
    );
  }
  statements.push(
    env.WEBMAIL_DB.prepare(
      `INSERT INTO sessions
        (id, user_id, token_hash, csrf_token_hash, ip_hash, user_agent,
         created_at, last_seen_at, expires_at, verified_factor)
       SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?
       WHERE COALESCE((SELECT credential_id FROM mail_passkeys WHERE user_id=?),'')=?
       AND EXISTS (SELECT 1 FROM users WHERE id=? AND status='active' AND (? IS NULL OR password_hash=?))
       AND (? IS NULL OR EXISTS (SELECT 1 FROM oidc_identities i JOIN users u ON u.id=i.user_id
         WHERE i.issuer=? AND i.subject=? AND i.user_id=? AND u.global_role='user' AND u.must_change_password=0))`
    ).bind(id, userId, tokenHash, csrfHash, ipHash, userAgent, now, now, expiresAt, factor,
      userId,factor,userId,password,password,oidc?.issuer ?? null,oidc?.issuer ?? null,oidc?.subject ?? null,userId)
  );
  const saved = await env.WEBMAIL_DB.batch(statements);
  if (saved.at(-1)?.meta.changes !== 1) throw new HttpError(403,"Vuelve a iniciar sesión.","factor_required");

  const sessions = await env.WEBMAIL_DB.prepare(
    `SELECT id FROM sessions
     WHERE user_id = ? AND revoked_at IS NULL AND expires_at > ?
     ORDER BY created_at DESC`
  ).bind(userId, now).all<{ id: string }>();
  const overflow = (sessions.results ?? []).slice(maxSessions(env));
  if (overflow.length) {
    const placeholders = overflow.map(() => "?").join(", ");
    await env.WEBMAIL_DB.prepare(
      `UPDATE sessions SET revoked_at = ?, revocation_reason = 'session_limit'
       WHERE id IN (${placeholders}) AND revoked_at IS NULL`
    ).bind(now, ...overflow.map((item) => item.id)).run();
  }
  return { id, token, csrfToken, expiresAt, ipHash };
}

async function principalMailboxes(env: Env, userId: string): Promise<PrincipalMailbox[]> {
  const result = await env.WEBMAIL_DB.prepare(
    `SELECT m.id, m.address, m.local_part, m.status, m.plus_addressing, mm.role
     FROM mailbox_members mm
     JOIN mailboxes m ON m.id = mm.mailbox_id
     WHERE mm.user_id = ? AND m.deleted_at IS NULL
     ORDER BY m.address COLLATE NOCASE`
  ).bind(userId).all<{
    id: string;
    address: string;
    local_part: string;
    status: PrincipalMailbox["status"];
    plus_addressing: number;
    role: PrincipalMailbox["role"];
  }>();
  return (result.results ?? []).map((mailbox) => ({
    id: mailbox.id,
    address: mailbox.address,
    localPart: mailbox.local_part,
    role: mailbox.role,
    status: mailbox.status,
    plusAddressing: mailbox.plus_addressing === 1
  }));
}

function principalFromRow(row: JoinedSessionUser, mailboxes: PrincipalMailbox[]): Principal {
  return {
    sessionId: row.session_id,
    sessionExpiresAt: row.expires_at,
    csrfTokenHash: row.csrf_token_hash,
    ipHash: row.ip_hash,
    user: {
      id: row.id,
      login: row.login,
      email: row.email,
      displayName: row.display_name,
      globalRole: row.global_role,
      status: row.status,
      mustChangePassword: row.must_change_password === 1
    },
    mailboxes
  };
}

export async function authenticateRequest(request: Request, env: Env): Promise<Principal> {
  const token = sessionToken(request);
  if (!token) throw new HttpError(401, "Authentication required", "authentication_required");
  const tokenHash = await sha256(token);
  const row = await env.WEBMAIL_DB.prepare(
    `SELECT
       u.*,
       s.id AS session_id, s.token_hash, s.csrf_token_hash, s.ip_hash, s.user_agent,
       s.created_at AS session_created_at, s.last_seen_at, s.expires_at,
       s.revoked_at, s.revocation_reason
     FROM sessions s
     JOIN users u ON u.id = s.user_id
     WHERE s.token_hash = ?
     LIMIT 1`
  ).bind(tokenHash).first<JoinedSessionUser>();
  if (!row || row.revoked_at) {
    throw new HttpError(401, "Authentication required", "authentication_required");
  }

  const nowMs = Date.now();
  const expired = new Date(row.expires_at).getTime() <= nowMs;
  const idleExpired = new Date(row.last_seen_at).getTime() + idleTtl(env) * 1000 <= nowMs;
  if (expired || idleExpired) {
    await env.WEBMAIL_DB.prepare(
      "UPDATE sessions SET revoked_at = ?, revocation_reason = ? WHERE id = ? AND revoked_at IS NULL"
    ).bind(isoNow(), expired ? "absolute_expiry" : "idle_expiry", row.session_id).run();
    throw new HttpError(401, "Authentication required", "session_expired");
  }
  if (row.status !== "active") {
    throw new HttpError(401, "Authentication required", "account_unavailable");
  }
  if (new Date(row.last_seen_at).getTime() + LAST_SEEN_WRITE_SECONDS * 1000 <= nowMs) {
    const now = isoNow();
    await env.WEBMAIL_DB.prepare(
      "UPDATE sessions SET last_seen_at = ? WHERE id = ? AND last_seen_at = ? AND revoked_at IS NULL"
    ).bind(now, row.session_id, row.last_seen_at).run();
    row.last_seen_at = now;
  }
  return principalFromRow(row, await principalMailboxes(env, row.id));
}

function sameHash(left: string, right: string): boolean {
  try {
    return constantTimeEqual(base64UrlToBytes(left), base64UrlToBytes(right));
  } catch {
    return false;
  }
}

export async function requireCsrf(request: Request, principal: Principal): Promise<void> {
  requireOrigin(request);
  const token = request.headers.get("x-csrf-token") || "";
  if (!/^[A-Za-z0-9_-]{43}$/.test(token) || !sameHash(await sha256(token), principal.csrfTokenHash)) {
    throw new HttpError(403, "CSRF validation failed", "csrf_rejected");
  }
}

export function requireAdmin(principal: Principal): void {
  if (principal.user.globalRole !== "admin") {
    throw new HttpError(403, "Forbidden", "admin_required");
  }
}

export async function verifyTurnstile(request: Request, env: Env, token: unknown, action: "login"|"signup" = "login"): Promise<boolean> {
  if (action === "login" && String(env.AUTH_TURNSTILE_ENABLED) !== "true") return true;
  const secret = env.TURNSTILE_SECRET_KEY?.trim() || "";
  if (!secret) throw new HttpError(503, "Login protection is not configured", "turnstile_misconfigured");
  if (typeof token !== "string" || token.length < 10 || token.length > 2048) return false;
  const body = new URLSearchParams({ secret, response: token });
  const ip = request.headers.get("cf-connecting-ip");
  if (ip) body.set("remoteip", ip);
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 5000);
  try {
    const response = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", {
      method: "POST",
      body,
      signal: controller.signal,
      redirect: "manual"
    });
    if (!response.ok) return false;
    const result = await response.json<{ success?: boolean; action?: string; hostname?: string }>();
    if (action === "signup") return result.success === true && result.action === action && result.hostname === "mail.relnets.com";
    return result.success === true && (!result.action || result.action === "login");
  } catch {
    return false;
  } finally {
    clearTimeout(timeout);
  }
}

async function recordLoginAttempt(
  env: Env,
  accountHash: string,
  ipHash: string,
  outcome: "success" | "failed" | "blocked", id:string = crypto.randomUUID()
): Promise<void> {
  await env.WEBMAIL_DB.prepare(
    "INSERT INTO login_attempts (id, account_hash, ip_hash, outcome, created_at) VALUES (?, ?, ?, ?, ?)"
  ).bind(id, accountHash, ipHash, outcome, isoNow()).run();
}

async function recentAttemptCount(
  env: Env,
  field: "account_hash" | "ip_hash",
  hash: string,
  since: string
): Promise<number> {
  const row = await env.WEBMAIL_DB.prepare(
    `SELECT COUNT(*) AS total FROM login_attempts
     WHERE ${field} = ? AND outcome != 'success' AND created_at >= ?`
  ).bind(hash, since).first<{ total: number }>();
  return row?.total ?? 0;
}

async function uniformDelay(attempts: number): Promise<void> {
  await new Promise<void>((resolve) => setTimeout(resolve, Math.min(650, 120 + attempts * 45)));
}

function loginFailure(): Response {
  return json({ error: LOGIN_ERROR, code: "invalid_credentials" }, 401);
}

// A domain qualifies a sign-in address. It never grants mailbox membership.
async function loginUser(env: Env, body: LoginBody): Promise<UserRow | null> {
  const identifier = typeof body.identifier === "string" ? body.identifier.trim().toLowerCase() : "";
  const domain = body.domain === undefined ? "" :
    typeof body.domain === "string" ? body.domain.trim().toLowerCase() : null;
  if (!identifier || identifier.length > 254 || domain === null ||
      (body.domain !== undefined && body.domain !== "" && !domain)) return null;
  if (domain && !mailDomains(env).includes(domain)) return null;
  if (domain || identifier.includes("@")) {
    const address = identifier.includes("@") ? identifier : `${identifier}@${domain}`;
    if (normalizeAddress(address) !== address || !isValidAddress(address) ||
        (domain && !address.endsWith("@" + domain))) return null;
    return env.WEBMAIL_DB.prepare("SELECT * FROM users WHERE email = ? COLLATE NOCASE")
      .bind(address).first<UserRow>();
  }
  return env.WEBMAIL_DB.prepare("SELECT * FROM users WHERE login = ? COLLATE NOCASE")
    .bind(identifier).first<UserRow>();
}

async function handleLogin(request: Request, env: Env): Promise<Response> {
  requireOrigin(request);
  const body = await readJsonObject<LoginBody>(request);
  const user = await loginUser(env, body);
  const identifier = typeof body.identifier === "string" ? body.identifier.trim().toLowerCase() : "";
  const password = typeof body.password === "string" ? body.password : "";
  const ipHash = await requestIpHash(request, env);
  const accountHash = await securityIdentifier(env, "account", user?.login || identifier || "invalid");
  const accountSince = new Date(Date.now() - 15 * 60 * 1000).toISOString();
  const ipSince = new Date(Date.now() - 60 * 60 * 1000).toISOString();
  const [accountAttempts, ipAttempts] = await Promise.all([
    recentAttemptCount(env, "account_hash", accountHash, accountSince),
    recentAttemptCount(env, "ip_hash", ipHash, ipSince)
  ]);

  const record = user?.password_hash && user.password_salt
    ? {
        hash: user.password_hash,
        salt: user.password_salt,
        algorithm: user.password_algorithm,
        iterations: user.password_iterations
      }
    : {
        hash: DUMMY_HASH,
        salt: DUMMY_SALT,
        algorithm: "PBKDF2-HMAC-SHA-256" as const,
        iterations: passwordIterations(env)
      };
  const passwordValid = await verifyPassword(password, record);
  const challengeValid = await verifyTurnstile(request, env, body.turnstileToken);
  const temporarilyLocked = Boolean(
    user?.locked_until && new Date(user.locked_until).getTime() > Date.now()
  );
  const rateBlocked = accountAttempts >= 10 || ipAttempts >= 40;
  const eligible = Boolean(
    user && user.status === "active" && !temporarilyLocked && !rateBlocked &&
    passwordValid && challengeValid
  );

  if (!eligible || !user) {
    const outcome = temporarilyLocked || rateBlocked ? "blocked" : "failed";
    await recordLoginAttempt(env, accountHash, ipHash, outcome);
    if (user && !passwordValid && user.status === "active" && !temporarilyLocked && !rateBlocked && challengeValid) {
      const failures = user.failed_login_count + 1;
      const lockSeconds = failures >= 5 ? Math.min(3600, 300 * (2 ** Math.min(4, failures - 5))) : 0;
      await env.WEBMAIL_DB.prepare(
        "UPDATE users SET failed_login_count = ?, locked_until = ?, updated_at = ? WHERE id = ?"
      ).bind(
        failures,
        lockSeconds ? new Date(Date.now() + lockSeconds * 1000).toISOString() : user.locked_until,
        isoNow(),
        user.id
      ).run();
    }
    await writeAudit(env, null, "auth.login_failed", "user", user?.id || null, {
      accountHash,
      outcome,
      reason: rateBlocked ? "rate_limit" : temporarilyLocked ? "temporary_lock" : !user ? "unknown_identifier" : user.status !== "active" ? "inactive_account" : !challengeValid ? "challenge_failed" : "invalid_password"
    }, ipHash);
    await uniformDelay(Math.max(accountAttempts, Math.min(ipAttempts, 10)));
    return loginFailure();
  }

  const key = await findKey(env,user.id);
  if (key) {
    // Reserve a failed attempt until the one-time second step succeeds.
    const ticket = randomToken();
    await recordLoginAttempt(env, accountHash, ipHash, "failed", await sha256(ticket));
    return beginFactor(request,env,"login",user,"",key,ticket);
  }
  const iterations = passwordIterations(env);
  const now = isoNow();
  const statements: D1PreparedStatement[] = [
    env.WEBMAIL_DB.prepare(
      `UPDATE users SET failed_login_count = 0, locked_until = NULL,
       last_login_at = ?, updated_at = ? WHERE id = ?`
    ).bind(now, now, user.id)
  ];
  if (passwordNeedsRehash(record, iterations)) {
    const upgraded = await hashPassword(password, iterations);
    statements.push(
      env.WEBMAIL_DB.prepare(
        `UPDATE users SET password_hash = ?, password_salt = ?, password_algorithm = ?,
         password_iterations = ?, updated_at = ? WHERE id = ?`
      ).bind(upgraded.hash, upgraded.salt, upgraded.algorithm, upgraded.iterations, now, user.id)
    );
  }
  await env.WEBMAIL_DB.batch(statements);
  await recordLoginAttempt(env, accountHash, ipHash, "success");
  const session = await createSession(request, env, user.id);
  await writeAudit(env, user.id, "auth.login_succeeded", "session", session.id, {}, ipHash);
  return jsonWithCookie({
    ok: true,
    csrfToken: session.csrfToken,
    mustChangePassword: user.must_change_password === 1
  }, 200, buildSessionCookie(session.token, session.expiresAt, sessionTtl(env)));
}

async function findSetupToken(
  env: Env,
  token: string
): Promise<{ id: string; userId: string; purpose: "initial_setup" | "password_reset" } | null> {
  if (!/^[A-Za-z0-9_-]{43}$/.test(token)) return null;
  const tokenHash = await sha256(token);
  const row = await env.WEBMAIL_DB.prepare(
    `SELECT id, user_id, purpose FROM recovery_tokens
     WHERE token_hash = ? AND purpose IN ('initial_setup', 'password_reset')
       AND used_at IS NULL AND revoked_at IS NULL AND expires_at > ?
     LIMIT 1`
  ).bind(tokenHash, isoNow()).first<{
    id: string;
    user_id: string;
    purpose: "initial_setup" | "password_reset";
  }>();
  return row ? { id: row.id, userId: row.user_id, purpose: row.purpose } : null;
}

async function handleSetup(request: Request, env: Env): Promise<Response> {
  requireOrigin(request);
  authSecret(env);
  const body = await readJsonObject<{ token?: unknown; password?: unknown; displayName?: unknown }>(request);
  const token = typeof body.token === "string" ? body.token : "";
  try {
    validateNewPassword(body.password);
  } catch (error) {
    throw new HttpError(400, error instanceof Error ? error.message : "Invalid password", "invalid_password");
  }

  const setupToken = await findSetupToken(env, token);
  if (!setupToken) {
    return json({ error: "El enlace no es válido o ya venció", code: "setup_token_invalid" }, 400);
  }
  const user = await env.WEBMAIL_DB.prepare(
    "SELECT * FROM users WHERE id = ? AND status != 'disabled'"
  ).bind(setupToken.userId).first<UserRow>();
  if (!user) return json({ error: "El enlace no es válido o ya venció", code: "setup_token_invalid" }, 400);

  const password = await hashPassword(body.password, passwordIterations(env));
  const displayName = typeof body.displayName === "string"
    ? body.displayName.trim().slice(0, 120)
    : user.display_name;
  const now = isoNow();
  const consumedBy = crypto.randomUUID();
  const results = await env.WEBMAIL_DB.batch([
    env.WEBMAIL_DB.prepare(
      `UPDATE recovery_tokens SET used_at = ?, consumed_by = ?
       WHERE id = ? AND used_at IS NULL AND revoked_at IS NULL AND expires_at > ?`
    ).bind(now, consumedBy, setupToken.id, now),
    env.WEBMAIL_DB.prepare(
      `UPDATE users SET password_hash = ?, password_salt = ?, password_algorithm = ?,
       password_iterations = ?, display_name = ?, status = 'active', must_change_password = 0,
       failed_login_count = 0, locked_until = NULL, updated_at = ?
       WHERE id = ? AND EXISTS (
         SELECT 1 FROM recovery_tokens WHERE id = ? AND consumed_by = ? AND used_at = ?
       )`
    ).bind(
      password.hash, password.salt, password.algorithm, password.iterations,
      displayName, now, user.id, setupToken.id, consumedBy, now
    ),
    env.WEBMAIL_DB.prepare(
      "UPDATE sessions SET revoked_at = ?, revocation_reason = 'setup_completed' WHERE user_id = ? AND revoked_at IS NULL"
    ).bind(now, user.id)
  ]);
  if (results[0]?.meta.changes !== 1 || results[1]?.meta.changes !== 1) {
    return json({ error: "El enlace no es válido o ya venció", code: "setup_token_invalid" }, 400);
  }

  if (await findKey(env,user.id)) return json({ok:true,sessionCreated:false});
  try {
    const session = await createSession(request, env, user.id);
    await writeAudit(env, user.id, `auth.${setupToken.purpose}_completed`, "user", user.id, {}, session.ipHash);
    return jsonWithCookie({ ok: true, csrfToken: session.csrfToken }, 200,
      buildSessionCookie(session.token, session.expiresAt, sessionTtl(env)));
  } catch (error) {
    console.error("setup_session_creation_failed");
    return json({
      ok: true,
      sessionCreated: false,
      message: "La contraseña fue configurada. Inicia sesión para continuar."
    }, 200);
  }
}

async function handleRecoveryCode(request: Request, env: Env): Promise<Response> {
  requireOrigin(request);
  const body = await readJsonObject<LoginBody & { code?: unknown }>(request);
  const code = typeof body.code === "string" ? body.code : "";
  const codeHash = await hashRecoveryCode(code);
  const user = await loginUser(env, body);
  const recovery = user?.status === "active"
    ? await env.WEBMAIL_DB.prepare(
        `SELECT id FROM recovery_codes
         WHERE user_id = ? AND code_hash = ? AND used_at IS NULL AND revoked_at IS NULL LIMIT 1`
      ).bind(user.id, codeHash).first<{ id: string }>()
    : null;
  if (!user || !recovery) {
    await uniformDelay(2);
    return loginFailure();
  }
  const consumedBy = crypto.randomUUID();
  const consumed = await env.WEBMAIL_DB.prepare(
    `UPDATE recovery_codes SET used_at = ?, consumed_by = ?
     WHERE id = ? AND used_at IS NULL AND revoked_at IS NULL`
  ).bind(isoNow(), consumedBy, recovery.id).run();
  if (consumed.meta.changes !== 1) return loginFailure();

  const setupToken = randomToken();
  const expiresAt = new Date(Date.now() + setupTokenTtl(env) * 1000).toISOString();
  await env.WEBMAIL_DB.prepare(
    `INSERT INTO recovery_tokens
      (id, user_id, token_hash, purpose, expires_at, created_at)
     VALUES (?, ?, ?, 'password_reset', ?, ?)`
  ).bind(crypto.randomUUID(), user.id, await sha256(setupToken), expiresAt, isoNow()).run();
  const ipHash = await requestIpHash(request, env);
  await writeAudit(env, user.id, "auth.recovery_code_consumed", "user", user.id, {}, ipHash);
  return json({
    ok: true,
    setupPath: `/#/setup?token=${encodeURIComponent(setupToken)}`,
    expiresAt
  });
}

async function handleSession(request: Request, env: Env, principal: Principal): Promise<Response> {
  const token = sessionToken(request);
  if (!token) throw new HttpError(401, "Authentication required", "authentication_required");
  const csrfToken = await csrfForSessionToken(token);
  if (!sameHash(await sha256(csrfToken), principal.csrfTokenHash)) {
    await env.WEBMAIL_DB.prepare(
      "UPDATE sessions SET revoked_at = ?, revocation_reason = 'csrf_integrity' WHERE id = ?"
    ).bind(isoNow(), principal.sessionId).run();
    throw new HttpError(401, "Authentication required", "session_invalid");
  }
  return json({
    csrfToken,
    user: principal.user,
    imageProxy:env.MAIL_IMAGE_PROXY_ENABLED === "true",
    internalDomains:env.INTERNAL_MAIL_ENABLED === "true" ? mailDomains(env) : [],
    internalOnly:!!await env.WEBMAIL_DB.prepare(
      "SELECT 1 FROM tenant_signups WHERE user_id=? AND verified_contact_hash LIKE 'native:%'"
    ).bind(principal.user.id).first(),
    smtp2go:env.SMTP2GO_ENABLED === "true",
    summaries:env.MAIL_SUMMARY_ENABLED === "true" && !!(env.MAIL_AI || env.AI),
    mailboxes: principal.mailboxes,
    sessionExpiresAt: principal.sessionExpiresAt,
    domain: env.MAIL_DOMAIN,
    turnstile: {
      enabled: String(env.AUTH_TURNSTILE_ENABLED) === "true",
      siteKey: String(env.AUTH_TURNSTILE_ENABLED) === "true" ? env.TURNSTILE_SITE_KEY : ""
    }
  });
}

async function handleLogout(request: Request, env: Env, principal: Principal): Promise<Response> {
  await requireCsrf(request, principal);
  await readJsonObject<Record<string, never>>(request);
  const now = isoNow();
  await env.WEBMAIL_DB.prepare(
    "UPDATE sessions SET revoked_at = ?, revocation_reason = 'logout' WHERE id = ? AND revoked_at IS NULL"
  ).bind(now, principal.sessionId).run();
  await writeAudit(env, principal.user.id, "auth.logout", "session", principal.sessionId, {}, principal.ipHash);
  return jsonWithCookie({ ok: true }, 200, clearSessionCookie());
}

async function handleLogoutAll(request: Request, env: Env, principal: Principal): Promise<Response> {
  await requireCsrf(request, principal);
  await readJsonObject<Record<string, never>>(request);
  const now = isoNow();
  await env.WEBMAIL_DB.prepare(
    "UPDATE sessions SET revoked_at = ?, revocation_reason = 'logout_all' WHERE user_id = ? AND revoked_at IS NULL"
  ).bind(now, principal.user.id).run();
  await writeAudit(env, principal.user.id, "auth.logout_all", "user", principal.user.id, {}, principal.ipHash);
  return jsonWithCookie({ ok: true }, 200, clearSessionCookie());
}

async function handleChangePassword(request: Request, env: Env, principal: Principal): Promise<Response> {
  await requireCsrf(request, principal);
  const body = await readJsonObject<{ currentPassword?: unknown; newPassword?: unknown }>(request);
  try {
    validateNewPassword(body.newPassword);
  } catch (error) {
    throw new HttpError(400, error instanceof Error ? error.message : "Invalid password", "invalid_password");
  }
  const user = await env.WEBMAIL_DB.prepare("SELECT * FROM users WHERE id = ?")
    .bind(principal.user.id).first<UserRow>();
  if (!user?.password_hash || !user.password_salt || !await verifyPassword(body.currentPassword, {
    hash: user.password_hash,
    salt: user.password_salt,
    algorithm: user.password_algorithm,
    iterations: user.password_iterations
  })) {
    throw new HttpError(400, "La contraseña actual no es válida", "current_password_invalid");
  }
  const factor = await findKey(env,user.id);
  const password = await hashPassword(body.newPassword, passwordIterations(env));
  const now = isoNow();
  await env.WEBMAIL_DB.batch([
    env.WEBMAIL_DB.prepare(
      `UPDATE users SET password_hash = ?, password_salt = ?, password_algorithm = ?,
       password_iterations = ?, must_change_password = 0, updated_at = ? WHERE id = ?`
    ).bind(password.hash, password.salt, password.algorithm, password.iterations, now, user.id),
    env.WEBMAIL_DB.prepare(
      "UPDATE sessions SET revoked_at = ?, revocation_reason = 'password_changed' WHERE user_id = ? AND revoked_at IS NULL"
    ).bind(now, user.id)
  ]);
  const session = await createSession(request, env, user.id, factor?.credential_id, password.hash);
  await writeAudit(env, user.id, "auth.password_changed", "user", user.id, {}, session.ipHash);
  return jsonWithCookie({ ok: true, csrfToken: session.csrfToken }, 200,
    buildSessionCookie(session.token, session.expiresAt, sessionTtl(env)));
}

export async function regenerateRecoveryCodes(
  env: Env,
  userId: string,
  actorUserId: string,
  ipHash: string
): Promise<string[]> {
  const codes = generateRecoveryCodes();
  const now = isoNow();
  const statements: D1PreparedStatement[] = [
    env.WEBMAIL_DB.prepare(
      "UPDATE recovery_codes SET revoked_at = ? WHERE user_id = ? AND used_at IS NULL AND revoked_at IS NULL"
    ).bind(now, userId)
  ];
  for (const code of codes) {
    statements.push(
      env.WEBMAIL_DB.prepare(
        `INSERT INTO recovery_codes
          (id, user_id, code_hash, created_at) VALUES (?, ?, ?, ?)`
      ).bind(crypto.randomUUID(), userId, await hashRecoveryCode(code), now)
    );
  }
  await env.WEBMAIL_DB.batch(statements);
  await writeAudit(env, actorUserId, "auth.recovery_codes_regenerated", "user", userId, {
    count: codes.length
  }, ipHash);
  return codes;
}

export async function createSetupToken(
  env: Env,
  userId: string,
  purpose: "initial_setup" | "password_reset" = "initial_setup"
): Promise<{ token: string; expiresAt: string }> {
  const token = randomToken();
  const now = isoNow();
  const expiresAt = new Date(Date.now() + setupTokenTtl(env) * 1000).toISOString();
  await env.WEBMAIL_DB.batch([
    env.WEBMAIL_DB.prepare(
      `UPDATE recovery_tokens SET revoked_at = ?
       WHERE user_id = ? AND purpose = ? AND used_at IS NULL AND revoked_at IS NULL`
    ).bind(now, userId, purpose),
    env.WEBMAIL_DB.prepare(
      `INSERT INTO recovery_tokens
        (id, user_id, token_hash, purpose, expires_at, created_at)
       VALUES (?, ?, ?, ?, ?, ?)`
    ).bind(crypto.randomUUID(), userId, await sha256(token), purpose, expiresAt, now)
  ]);
  return { token, expiresAt };
}

export async function handlePublicAuth(request: Request, env: Env): Promise<Response | null> {
  const path = new URL(request.url).pathname;
  if (request.method !== "POST") return null;
  if (path === "/api/auth/login") return handleLogin(request, env);
  if (path === "/api/auth/factor") {
    requireOrigin(request);
    const body = await readJsonObject<{ticket:string}>(request);
    const proof = await finishFactor(request,env,"login",body);
    const session = await createSession(request,env,proof.id,proof.credential,proof.password);
    const now = isoNow();
    await env.WEBMAIL_DB.batch([
      env.WEBMAIL_DB.prepare("UPDATE login_attempts SET outcome='success' WHERE id=?")
        .bind(await sha256(body.ticket)),
      env.WEBMAIL_DB.prepare(`UPDATE users SET failed_login_count=0, locked_until=NULL,
        last_login_at=?, updated_at=? WHERE id=? AND password_hash=?`).bind(now,now,proof.id,proof.password)
    ]);
    await writeAudit(env,proof.id,"auth.login_succeeded","session",session.id,{mfa:true},session.ipHash);
    return jsonWithCookie({ok:true,csrfToken:session.csrfToken,recovered:!proof.credential},200,
      buildSessionCookie(session.token,session.expiresAt,sessionTtl(env)));
  }
  if (path === "/api/auth/setup") return handleSetup(request, env);
  if (path === "/api/auth/recovery-code") return handleRecoveryCode(request, env);
  return null;
}

export async function manageFactor(request:Request,env:Env,principal:Principal):Promise<Response> {
  const id = principal.user.id;
  const key = await findKey(env,id);
  if (request.method === "GET") return json({enabled:!!key});
  if (request.method !== "POST") return json({error:"Método no permitido"},405);
  const body = await readJsonObject<{purpose?:unknown;password?:unknown;ticket?:unknown}>(request);
  if (body.purpose !== "enroll" && body.purpose !== "remove") throw new HttpError(400,"Acción no válida");
  if (body.ticket) {
    await finishFactor(request,env,body.purpose,body,principal.sessionId,id);
    return json({enabled:body.purpose==="enroll"});
  }
  const account = await securityIdentifier(env,"account","factor:"+id);
  if (await recentAttemptCount(env,"account_hash",account,new Date(Date.now()-900000).toISOString())>=5) {
    throw new HttpError(429,"Espera antes de volver a intentarlo.");
  }
  const user = await env.WEBMAIL_DB.prepare("SELECT * FROM users WHERE id=? AND status='active'").bind(id).first<UserRow>();
  if (!user?.password_hash || !user.password_salt || !await verifyPassword(body.password,{
    hash:user.password_hash,salt:user.password_salt,algorithm:user.password_algorithm,iterations:user.password_iterations
  })) {
    await recordLoginAttempt(env,account,principal.ipHash,"failed");
    throw new HttpError(403,"Verifica la contraseña actual.");
  }
  return beginFactor(request,env,body.purpose,user,principal.sessionId,key);
}

export async function handleAuthenticatedAuth(
  request: Request,
  env: Env,
  principal: Principal
): Promise<Response | null> {
  const path = new URL(request.url).pathname;
  if (path === "/api/auth/session" && request.method === "GET") {
    return handleSession(request, env, principal);
  }
  if (path === "/api/auth/logout" && request.method === "POST") {
    return handleLogout(request, env, principal);
  }
  if (path === "/api/auth/logout-all" && request.method === "POST") {
    return handleLogoutAll(request, env, principal);
  }
  if (path === "/api/auth/change-password" && request.method === "POST") {
    return handleChangePassword(request, env, principal);
  }
  return null;
}

export function isPublicAuthPath(path: string): boolean {
  return ["/api/auth/factor", "/api/auth/login", "/api/auth/setup", "/api/auth/recovery-code"].includes(path);
}

export function setupLink(request: Request, token: string): string {
  const origin = new URL(request.url).origin;
  return `${origin}/#/setup?token=${encodeURIComponent(token)}`;
}

export function validateLogin(value: unknown): string {
  if (typeof value !== "string") throw new HttpError(400, "Invalid login", "invalid_login");
  const login = value.trim().toLowerCase();
  if (!/^[a-z0-9][a-z0-9._-]{2,63}$/.test(login)) {
    throw new HttpError(400, "El usuario debe tener entre 3 y 64 caracteres ASCII válidos", "invalid_login");
  }
  return login;
}

export function validateUserEmail(value: unknown): string {
  if (typeof value !== "string") throw new HttpError(400, "Invalid email", "invalid_email");
  const email = normalizeAddress(value);
  if (!isValidAddress(email)) throw new HttpError(400, "Correo no válido", "invalid_email");
  return email;
}

export async function cleanupAuthRecords(env: Env): Promise<void> {
  const nowValue = isoNow();
  const thirtyDaysAgo = new Date(Date.now() - 30 * 86_400_000).toISOString();
  await env.WEBMAIL_DB.batch([
    env.WEBMAIL_DB.prepare("DELETE FROM mail_challenges WHERE expires_at<=?").bind(Date.now()),
    env.WEBMAIL_DB.prepare("DELETE FROM mail_proxy_budget WHERE day<?").bind(thirtyDaysAgo.slice(0,10)),
    env.WEBMAIL_DB.prepare("DELETE FROM mail_ai_usage WHERE day<?").bind(thirtyDaysAgo.slice(0,10)),
    env.WEBMAIL_DB.prepare("DELETE FROM login_attempts WHERE created_at < ?").bind(thirtyDaysAgo),
    env.WEBMAIL_DB.prepare("DELETE FROM oidc_auth_requests WHERE expires_at < ?").bind(nowValue),
    env.WEBMAIL_DB.prepare("DELETE FROM signup_rate_buckets WHERE expires_at < ?").bind(nowValue),
    env.WEBMAIL_DB.prepare(
      `DELETE FROM sessions
       WHERE (expires_at < ? OR revoked_at IS NOT NULL)
         AND COALESCE(revoked_at, expires_at) < ?`
    ).bind(nowValue, thirtyDaysAgo),
    env.WEBMAIL_DB.prepare(
      `DELETE FROM recovery_tokens
       WHERE (expires_at < ? OR used_at IS NOT NULL OR revoked_at IS NOT NULL)
         AND created_at < ?`
    ).bind(nowValue, thirtyDaysAgo)
  ]);
}

/** Create a regular revocable webmail session after a verified OIDC login. */
export async function establishOidcSession(request: Request, env: Env, userId: string, issuer: string, subject: string): Promise<{ cookie: string }> {
  const session = await createSession(request, env, userId, "", null, {issuer,subject});
  await writeAudit(env, userId, "auth.oidc_login_succeeded", "session", session.id, {}, session.ipHash);
  return { cookie: buildSessionCookie(session.token, session.expiresAt, sessionTtl(env)) };
}
