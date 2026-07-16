import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { handleAdminRequest } from "../src/admin";
import { bytesToBase64Url, randomBytes, sha256 } from "../src/security";
import type { Principal } from "../src/types";

const seedIds = [
  "ae3c7a10-2de1-4aac-8a6e-7202130e6101",
  "ae3c7a10-2de1-4aac-8a6e-7202130e6102",
  "ae3c7a10-2de1-4aac-8a6e-7202130e6103",
  "ae3c7a10-2de1-4aac-8a6e-7202130e6104"
];
let admin: Principal;
let csrfToken: string;

async function request(path: string, method = "GET", body?: unknown, extra: Record<string, string> = {}) {
  const headers = new Headers(extra);
  if (method !== "GET") {
    headers.set("origin", "https://mail.relead.com.mx");
    headers.set("content-type", "application/json");
    headers.set("x-csrf-token", csrfToken);
  }
  const req = new Request(`https://mail.relead.com.mx${path}`, {
    method,
    headers,
    ...(body === undefined ? {} : { body: JSON.stringify(body) })
  });
  return handleAdminRequest(req, env, admin);
}

beforeEach(async () => {
  await env.WEBMAIL_DB.batch([
    env.WEBMAIL_DB.prepare("DELETE FROM admin_operations"),
    env.WEBMAIL_DB.prepare("DELETE FROM audit_logs"),
    env.WEBMAIL_DB.prepare("DELETE FROM login_attempts"),
    env.WEBMAIL_DB.prepare("DELETE FROM sessions"),
    env.WEBMAIL_DB.prepare("DELETE FROM recovery_codes"),
    env.WEBMAIL_DB.prepare("DELETE FROM recovery_tokens"),
    env.WEBMAIL_DB.prepare("DELETE FROM mailbox_members"),
    env.WEBMAIL_DB.prepare(
      `DELETE FROM mailboxes WHERE id NOT IN (${seedIds.map(() => "?").join(",")})`
    ).bind(...seedIds),
    env.WEBMAIL_DB.prepare("DELETE FROM users")
  ]);
  const adminId = crypto.randomUUID();
  const timestamp = new Date().toISOString();
  await env.WEBMAIL_DB.prepare(
    `INSERT INTO users
      (id, login, email, display_name, global_role, status, must_change_password, created_at, updated_at)
     VALUES (?, 'admin', 'admin@example.com', 'Admin', 'admin', 'active', 0, ?, ?)`
  ).bind(adminId, timestamp, timestamp).run();
  csrfToken = bytesToBase64Url(randomBytes(32));
  admin = {
    sessionId: crypto.randomUUID(),
    sessionExpiresAt: new Date(Date.now() + 60_000).toISOString(),
    csrfTokenHash: await sha256(csrfToken),
    ipHash: "admin-ip-hash",
    user: {
      id: adminId,
      login: "admin",
      email: "admin@example.com",
      displayName: "Admin",
      globalRole: "admin",
      status: "active",
      mustChangePassword: false
    },
    mailboxes: []
  };
});

describe("administrative users and mailboxes", () => {
  it("creates a pending user, returns a one-time setup link, and audits the action", async () => {
    const response = await request("/api/admin/users", "POST", {
      login: "ventas",
      email: "ventas@example.com",
      displayName: "Equipo Ventas",
      globalRole: "user"
    });
    expect(response?.status).toBe(201);
    const result = await response?.json<{ user: { id: string; status: string }; setupLink: string }>();
    expect(result?.user.status).toBe("pending");
    expect(result?.setupLink).toContain("/#/setup?token=");
    expect(result?.setupLink).not.toContain("password");
    const token = await env.WEBMAIL_DB.prepare(
      "SELECT token_hash FROM recovery_tokens WHERE user_id = ?"
    ).bind(result?.user.id).first<{ token_hash: string }>();
    expect(token?.token_hash).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(token?.token_hash).not.toBe(result?.setupLink.split("token=")[1]);
    const audit = await env.WEBMAIL_DB.prepare(
      "SELECT action, metadata_json FROM audit_logs WHERE resource_id = ?"
    ).bind(result?.user.id).first<{ action: string; metadata_json: string }>();
    expect(audit?.action).toBe("admin.user_created");
    expect(audit?.metadata_json).not.toContain("token");
  });

  it("activates a catch-all mailbox without an external API call", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    const response = await request("/api/admin/mailboxes", "POST", {
      localPart: "support-test",
      plusAddressing: true
    });
    expect(response?.status).toBe(201);
    await expect(response?.json()).resolves.toMatchObject({
      mailbox: { address: "support-test@relead.com.mx", status: "active" },
      provisioning: { status: "active", externalRuleId: null }
    });
    expect(fetchSpy).not.toHaveBeenCalled();
    fetchSpy.mockRestore();
  });

  it("creates user, mailbox, owner membership, setup link, and idempotent saga result", async () => {
    const key = "combined-create-request-0001";
    const payload = {
      login: "soporte",
      email: "soporte@example.com",
      displayName: "Equipo Soporte",
      localPart: "soporte-test",
      plusAddressing: true
    };
    const first = await request("/api/admin/users-with-mailbox", "POST", payload, {
      "idempotency-key": key
    });
    expect(first?.status).toBe(201);
    const created = await first?.json<{
      user: { id: string };
      mailbox: { id: string; role: string };
      setupLink: string;
      status: string;
    }>();
    expect(created).toMatchObject({ status: "completed", mailbox: { role: "owner" } });
    expect(created?.setupLink).toContain("/#/setup?token=");
    const membership = await env.WEBMAIL_DB.prepare(
      "SELECT role FROM mailbox_members WHERE mailbox_id = ? AND user_id = ?"
    ).bind(created?.mailbox.id, created?.user.id).first<{ role: string }>();
    expect(membership?.role).toBe("owner");

    const replay = await request("/api/admin/users-with-mailbox", "POST", payload, {
      "idempotency-key": key
    });
    expect(replay?.status).toBe(200);
    await expect(replay?.json()).resolves.toMatchObject({
      replay: true,
      status: "completed",
      setupLink: null
    });
    const count = await env.WEBMAIL_DB.prepare(
      "SELECT COUNT(*) AS total FROM users WHERE login = 'soporte'"
    ).first<{ total: number }>();
    expect(count?.total).toBe(1);
  });

  it("revokes sessions when an administrator disables a user", async () => {
    const userId = crypto.randomUUID();
    const timestamp = new Date().toISOString();
    await env.WEBMAIL_DB.batch([
      env.WEBMAIL_DB.prepare(
        `INSERT INTO users
          (id, login, email, display_name, global_role, status, must_change_password, created_at, updated_at)
         VALUES (?, 'disabled-test', 'disabled@example.com', 'Disabled', 'user', 'active', 0, ?, ?)`
      ).bind(userId, timestamp, timestamp),
      env.WEBMAIL_DB.prepare(
        `INSERT INTO sessions
          (id, user_id, token_hash, csrf_token_hash, ip_hash, created_at, last_seen_at, expires_at)
         VALUES (?, ?, ?, ?, 'ip', ?, ?, ?)`
      ).bind(
        crypto.randomUUID(), userId, await sha256(randomBytes(32).join("")), await sha256("csrf"),
        timestamp, timestamp, new Date(Date.now() + 60_000).toISOString()
      )
    ]);
    const response = await request(`/api/admin/users/${userId}`, "PATCH", { status: "disabled" });
    expect(response?.status).toBe(200);
    const session = await env.WEBMAIL_DB.prepare(
      "SELECT revoked_at, revocation_reason FROM sessions WHERE user_id = ?"
    ).bind(userId).first<{ revoked_at: string | null; revocation_reason: string | null }>();
    expect(session?.revoked_at).not.toBeNull();
    expect(session?.revocation_reason).toBe("user_disabled");
  });
});
