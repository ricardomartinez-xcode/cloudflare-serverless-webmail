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
  it("restricts aggregate service budgets to admins without exposing secrets or messages", async () => {
    const req=new Request("https://mail.relnets.com/api/admin/summary");
    await expect(handleAdminRequest(req,env,{...admin,user:{...admin.user,globalRole:"user"}}))
      .rejects.toMatchObject({status:403});
    const settings:Env={...env,SMTP2GO_API_KEY:"synthetic-marker",MAIL_SUMMARY_ENABLED:"true",
      AI:{async run(){throw new Error("unexpected inference");}}};
    const result=await handleAdminRequest(req,settings,admin);
    const data=await result!.json();
    expect(data).toMatchObject({services:{aiEnabled:true,aiBinding:true,aiDayLimit:25,aiUserLimit:3,
      smtpSelected:false,smtpCredential:true},summary:{aiToday:expect.any(Number),smtpRecipients24h:expect.any(Number)}});
    expect(JSON.stringify(data)).not.toContain("synthetic-marker");
  });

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
      mailbox: { address: "support-test@relnets.com", status: "active" },
      provisioning: { status: "active", externalRuleId: null }
    });
    expect(fetchSpy).not.toHaveBeenCalled();
    fetchSpy.mockRestore();
  });

  it("assigns a standalone mailbox owner and deletes only after disabling it, preserving history", async () => {
    const response = await request("/api/admin/mailboxes", "POST", {localPart:"delete-test"});
    const data = await response!.json<{mailbox:{id:string,address:string}}>();
    const {id,address}=data.mailbox;
    const owner = await env.WEBMAIL_DB.prepare("SELECT role FROM mailbox_members WHERE mailbox_id=? AND user_id=?").bind(id,admin.user.id).first<{role:string}>();
    expect(owner?.role).toBe("owner");
    await expect(request(`/api/admin/mailboxes/${id}`,"DELETE",{confirmation:address})).rejects.toMatchObject({status:409});
    await request(`/api/admin/mailboxes/${id}`,"PATCH",{status:"disabled"});
    await expect(request(`/api/admin/mailboxes/${id}`,"DELETE",{confirmation:"wrong"})).rejects.toMatchObject({status:400});
    const messageId=crypto.randomUUID();
    await env.WEBMAIL_DB.prepare(`INSERT INTO messages(id,mailbox_id,mailbox,direction,sender,envelope_sender,body_key,received_at,delivery_status) VALUES(?,?,?,'inbound','test@example.com','test@example.com','test-body',?,'received')`).bind(messageId,id,address,new Date().toISOString()).run();
    try {
      const deleted=await request(`/api/admin/mailboxes/${id}`,"DELETE",{confirmation:address});
      expect(deleted?.status).toBe(200);
      await expect(deleted?.json()).resolves.toMatchObject({ok:true,archivedMessages:1});
      expect(await env.WEBMAIL_DB.prepare("SELECT id FROM mailboxes WHERE id=?").bind(id).first()).toBeNull();
      expect(await env.WEBMAIL_DB.prepare("SELECT mailbox_id,mailbox FROM messages WHERE id=?").bind(messageId).first()).toMatchObject({mailbox_id:null,mailbox:address});
      const recreated=await request("/api/admin/mailboxes","POST",{localPart:"delete-test"});
      expect(recreated?.status).toBe(201);
      const summary=await request("/api/admin/summary");
      expect(summary?.status).toBe(200);
      const record=await summary?.json<{summary:{archivedMessages:number}}>();
      expect(record?.summary.archivedMessages).toBeGreaterThan(0);
    } finally {await env.WEBMAIL_DB.prepare("DELETE FROM messages WHERE id=?").bind(messageId).run();}
  });

  it("allows deletion of a disabled user only with confirmation and protects active users", async () => {
    await expect(request(`/api/admin/users/${admin.user.id}`,"DELETE",{confirmation:"admin"})).rejects.toMatchObject({status:409});
    const id=crypto.randomUUID(), now=new Date().toISOString();
    await env.WEBMAIL_DB.prepare(`INSERT INTO users(id,login,email,display_name,global_role,status,must_change_password,created_at,updated_at) VALUES(?,'delete-user','delete-user@example.com','Delete','user','disabled',0,?,?)`).bind(id,now,now).run();
    await expect(request(`/api/admin/users/${id}`,"DELETE",{confirmation:"wrong"})).rejects.toMatchObject({status:400});
    const deleted=await request(`/api/admin/users/${id}`,"DELETE",{confirmation:"delete-user"});
    expect(deleted?.status).toBe(200);
    expect(await env.WEBMAIL_DB.prepare("SELECT id FROM users WHERE id=?").bind(id).first()).toBeNull();
    expect(await env.WEBMAIL_DB.prepare("SELECT action FROM audit_logs WHERE resource_id=?").bind(id).first()).toMatchObject({action:"admin.user_deleted"});
  });

  it("uses the scoped mailbox address as a regular user's identity", async () => {
    const path = "/api/admin/users-with-mailbox";
    const headers = { "idempotency-key": "combined-domain-request-0001" };
    const payload = { localPart: "team-domain", loginMode: "mailbox", displayName: "Team" };
    for (const extra of [{globalRole:"admin"}, {email:"other@example.com"}, {login:"other"}, {loginMode:"unknown"}]) {
      await expect(request(path, "POST", {...payload,...extra}, headers)).rejects.toMatchObject({status:400});
    }
    const result = await request(path, "POST", payload, headers);
    expect(result?.status).toBe(201);
    const email = "team-domain@" + env.MAIL_DOMAIN;
    expect(await env.WEBMAIL_DB.prepare("SELECT login,email,global_role FROM users WHERE email=?")
      .bind(email).first()).toEqual({login:email, email, global_role:"user"});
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

describe("SMTP2GO diagnostics", () => {
  it("checks role and CSRF before contacting the provider", async () => {
    const req = new Request("https://mail.relnets.com/api/admin/smtp2go",{method:"POST"});
    const user = {...admin, user:{...admin.user,globalRole:"user" as const}};
    await expect(handleAdminRequest(req,env,user)).rejects.toMatchObject({status:403,code:"admin_required"});
    await expect(handleAdminRequest(req,env,admin)).rejects.toMatchObject({status:403});
    const unconfigured=await request("/api/admin/smtp2go","POST",{});
    expect(await unconfigured!.json()).toEqual({configured:false,enabled:false,cycle:null});
  });

  it("reports only hosted domains and aggregate budgets without sending or returning credentials",async()=>{
    const settings={...env,SMTP2GO_API_KEY:"synthetic-test-only",SMTP2GO_SENDER_DOMAINS:"relnets.com,other.test"} as Env;
    const probe=()=>handleAdminRequest(new Request("https://mail.relnets.com/api/admin/smtp2go",{
      method:"POST",headers:{"x-csrf-token":csrfToken,origin:"https://mail.relnets.com"}
    }),settings,admin);
    const upstream=vi.spyOn(globalThis,"fetch").mockImplementation(async()=>Response.json({
      data:{cycle_max:1000,cycle_used:880,cycle_remaining:120}
    }));
    const db=env.WEBMAIL_DB;
    await db.prepare("DELETE FROM mail_smtp2go_probe").run();
    try {
      await db.prepare("INSERT INTO smtp2go_attempts VALUES('today',unixepoch(),16),('earlier',unixepoch()-100000,30),('expired',unixepoch()-3000000,33)").run();
      const result=await probe();
      const data=await result!.json();
      expect(result!.status).toBe(200);
      expect(data).toMatchObject({configured:true,enabled:false,budget:{
        dayUsed:16,monthUsed:46,dayLimit:180,monthLimit:900,remaining:20,reserve:100,
        domains:["relnets.com"],individualInternalOnly:true
      }});
      expect(JSON.stringify(data)).not.toContain("synthetic-test-only");
      expect((await probe())!.status).toBe(429);
      expect(upstream).toHaveBeenCalledTimes(1);
      expect(upstream.mock.calls[0][0]).toBe("https://api.smtp2go.com/v3/stats/email_cycle");
    } finally {
      upstream.mockRestore();
      await db.prepare("DELETE FROM smtp2go_attempts").run();
      await db.prepare("DELETE FROM mail_smtp2go_probe").run();
    }
  });
});
