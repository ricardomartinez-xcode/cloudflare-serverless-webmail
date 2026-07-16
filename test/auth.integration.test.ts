import { env } from "cloudflare:workers";
import { createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { beforeEach, describe, expect, it } from "vitest";
import worker from "../src/index";
import { hashPassword, hashRecoveryCode, randomToken, sha256 } from "../src/security";

async function resetAuthData(): Promise<void> {
  await env.WEBMAIL_DB.batch([
    env.WEBMAIL_DB.prepare("DELETE FROM admin_operations"),
    env.WEBMAIL_DB.prepare("DELETE FROM audit_logs"),
    env.WEBMAIL_DB.prepare("DELETE FROM login_attempts"),
    env.WEBMAIL_DB.prepare("DELETE FROM sessions"),
    env.WEBMAIL_DB.prepare("DELETE FROM recovery_codes"),
    env.WEBMAIL_DB.prepare("DELETE FROM recovery_tokens"),
    env.WEBMAIL_DB.prepare("DELETE FROM mailbox_members"),
    env.WEBMAIL_DB.prepare("DELETE FROM users")
  ]);
}

async function createUser(options: {
  login?: string;
  status?: "pending" | "active" | "disabled";
  globalRole?: "admin" | "user";
  password?: string;
} = {}): Promise<{ id: string; password: string }> {
  const id = crypto.randomUUID();
  const login = options.login || "alice";
  const password = options.password || "frase de acceso segura";
  const record = options.status === "pending" ? null : await hashPassword(password, 100_000);
  const timestamp = new Date().toISOString();
  await env.WEBMAIL_DB.prepare(
    `INSERT INTO users
      (id, login, email, display_name, password_hash, password_salt,
       password_algorithm, password_iterations, global_role, status,
       must_change_password, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, 'PBKDF2-HMAC-SHA-256', 100000, ?, ?, ?, ?, ?)`
  ).bind(
    id,
    login,
    `${login}@example.com`,
    login,
    record?.hash || null,
    record?.salt || null,
    options.globalRole || "user",
    options.status || "active",
    options.status === "pending" ? 1 : 0,
    timestamp,
    timestamp
  ).run();
  return { id, password };
}

async function dispatch(path: string, init: RequestInit = {}): Promise<Response> {
  const request = new Request(`https://mail.relead.com.mx${path}`, init);
  const ctx = createExecutionContext();
  const response = await worker.fetch(request, env, ctx);
  await waitOnExecutionContext(ctx);
  return response;
}

async function login(identifier: string, password: string, ip = "203.0.113.10") {
  const response = await dispatch("/api/auth/login", {
    method: "POST",
    headers: {
      origin: "https://mail.relead.com.mx",
      "content-type": "application/json",
      "cf-connecting-ip": ip
    },
    body: JSON.stringify({ identifier, password })
  });
  const body = await response.json<{ csrfToken?: string; error?: string }>();
  const setCookie = response.headers.get("set-cookie") || "";
  return {
    response,
    body,
    cookie: setCookie.split(";", 1)[0]
  };
}

beforeEach(resetAuthData);

describe("native login and sessions", () => {
  it("logs in with a native password and restores the session from a hashed token", async () => {
    const user = await createUser();
    const authenticated = await login("ALICE", user.password);
    expect(authenticated.response.status).toBe(200);
    expect(authenticated.cookie).toMatch(/^__Host-webmail_session=/);
    expect(authenticated.body.csrfToken).toMatch(/^[A-Za-z0-9_-]{43}$/);

    const stored = await env.WEBMAIL_DB.prepare("SELECT token_hash FROM sessions WHERE user_id = ?")
      .bind(user.id).first<{ token_hash: string }>();
    expect(stored?.token_hash).not.toContain(authenticated.cookie.split("=")[1]);

    const session = await dispatch("/api/auth/session", {
      headers: { cookie: authenticated.cookie }
    });
    expect(session.status).toBe(200);
    await expect(session.json()).resolves.toMatchObject({
      user: { login: "alice", globalRole: "user" },
      csrfToken: authenticated.body.csrfToken
    });
  });

  it("rejects missing CSRF and revokes the current session on logout", async () => {
    const user = await createUser();
    const authenticated = await login("alice", user.password);
    const missing = await dispatch("/api/auth/logout", {
      method: "POST",
      headers: {
        origin: "https://mail.relead.com.mx",
        "content-type": "application/json",
        cookie: authenticated.cookie
      },
      body: "{}"
    });
    expect(missing.status).toBe(403);

    const logout = await dispatch("/api/auth/logout", {
      method: "POST",
      headers: {
        origin: "https://mail.relead.com.mx",
        "content-type": "application/json",
        "x-csrf-token": authenticated.body.csrfToken || "",
        cookie: authenticated.cookie
      },
      body: "{}"
    });
    expect(logout.status).toBe(200);
    expect(logout.headers.get("set-cookie")).toContain("Max-Age=0");
    expect((await dispatch("/api/auth/session", { headers: { cookie: authenticated.cookie } })).status).toBe(401);
  });

  it("expires absolute sessions and denies disabled users", async () => {
    const first = await createUser();
    const authenticated = await login("alice", first.password);
    await env.WEBMAIL_DB.prepare("UPDATE sessions SET expires_at = ? WHERE user_id = ?")
      .bind("2000-01-01T00:00:00.000Z", first.id).run();
    expect((await dispatch("/api/auth/session", { headers: { cookie: authenticated.cookie } })).status).toBe(401);

    await resetAuthData();
    const second = await createUser();
    const secondSession = await login("alice", second.password);
    await env.WEBMAIL_DB.prepare("UPDATE users SET status = 'disabled' WHERE id = ?").bind(second.id).run();
    expect((await dispatch("/api/auth/session", { headers: { cookie: secondSession.cookie } })).status).toBe(401);
  });

  it("applies progressive temporary lockout with one generic login error", async () => {
    const user = await createUser();
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const failed = await login("alice", "una contraseña incorrecta", `203.0.113.${attempt + 1}`);
      expect(failed.response.status).toBe(401);
      expect(failed.body.error).toBe("Credenciales inválidas o cuenta temporalmente bloqueada");
    }
    const locked = await env.WEBMAIL_DB.prepare(
      "SELECT failed_login_count, locked_until FROM users WHERE id = ?"
    ).bind(user.id).first<{ failed_login_count: number; locked_until: string | null }>();
    expect(locked?.failed_login_count).toBe(5);
    expect(new Date(locked?.locked_until || 0).getTime()).toBeGreaterThan(Date.now());
    const validButLocked = await login("alice", user.password, "198.51.100.20");
    expect(validButLocked.response.status).toBe(401);
    expect(validButLocked.body.error).toBe("Credenciales inválidas o cuenta temporalmente bloqueada");
  });
});

describe("one-time setup and recovery", () => {
  it("consumes an initial setup token only once", async () => {
    const user = await createUser({ status: "pending" });
    const token = randomToken();
    const timestamp = new Date().toISOString();
    await env.WEBMAIL_DB.prepare(
      `INSERT INTO recovery_tokens
        (id, user_id, token_hash, purpose, expires_at, created_at)
       VALUES (?, ?, ?, 'initial_setup', ?, ?)`
    ).bind(
      crypto.randomUUID(), user.id, await sha256(token),
      new Date(Date.now() + 60_000).toISOString(), timestamp
    ).run();
    const setupRequest = () => dispatch("/api/auth/setup", {
      method: "POST",
      headers: { origin: "https://mail.relead.com.mx", "content-type": "application/json" },
      body: JSON.stringify({ token, password: "nueva frase de acceso segura", displayName: "Alice" })
    });
    expect((await setupRequest()).status).toBe(200);
    expect((await setupRequest()).status).toBe(400);
    const active = await env.WEBMAIL_DB.prepare("SELECT status, password_hash FROM users WHERE id = ?")
      .bind(user.id).first<{ status: string; password_hash: string | null }>();
    expect(active?.status).toBe("active");
    expect(active?.password_hash).not.toBeNull();
  });

  it("consumes a recovery code once and returns a short-lived reset setup path", async () => {
    const user = await createUser();
    const code = "ABCDE-FGHIJ-KLMNP";
    await env.WEBMAIL_DB.prepare(
      "INSERT INTO recovery_codes (id, user_id, code_hash, created_at) VALUES (?, ?, ?, ?)"
    ).bind(crypto.randomUUID(), user.id, await hashRecoveryCode(code), new Date().toISOString()).run();
    const recover = () => dispatch("/api/auth/recovery-code", {
      method: "POST",
      headers: { origin: "https://mail.relead.com.mx", "content-type": "application/json" },
      body: JSON.stringify({ identifier: "alice", code })
    });
    const first = await recover();
    expect(first.status).toBe(200);
    await expect(first.json()).resolves.toMatchObject({ ok: true, setupPath: expect.stringContaining("/#/setup?token=") });
    expect((await recover()).status).toBe(401);
  });
});
