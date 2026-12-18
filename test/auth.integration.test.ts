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

async function login(identifier: string, password: string, ip = "203.0.113.10", domain?: unknown) {
  const response = await dispatch("/api/auth/login", {
    method: "POST",
    headers: {
      origin: "https://mail.relead.com.mx",
      "content-type": "application/json",
      "cf-connecting-ip": ip
    },
    body: JSON.stringify({ identifier, password, domain })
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
  it("isolates equal names across domains and never falls back to a global login", async () => {
    const legacy = await createUser({ login: "sales" });
    const domains = ["relnets.com", "relead.com.mx"];
    for (const domain of domains) {
      const email = "sales@" + domain;
      const user = await createUser({ login: email, password: "synthetic password " + domain });
      await env.WEBMAIL_DB.prepare("UPDATE users SET email=login WHERE id=?").bind(user.id).run();
      const result = await login("SALES", user.password, undefined, domain.toUpperCase());
      expect(result.response.status).toBe(200);
      const session = await dispatch("/api/auth/session", { headers: { cookie: result.cookie } });
      await expect(session.json()).resolves.toMatchObject({ user: { login: email } });
      expect((await login(email, user.password)).response.status).toBe(200);
    }
    expect((await login("sales", legacy.password)).response.status).toBe(200);
    for (const domain of [...domains, "example.com", " ", null, ["relnets.com"]]) {
      expect((await login("sales", legacy.password, undefined, domain)).response.status).toBe(401);
    }
    expect((await login("sales@relnets.com", "synthetic password relnets.com", undefined, domains[1])).response.status).toBe(401);
    expect((await login("sales", "synthetic password relnets.com", undefined, domains[1])).response.status).toBe(401);
  });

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
  it("advertises the native password bounds and applies them on change", async () => {
    const config = await dispatch("/api/auth/config", {});
    expect(await config.json()).toMatchObject({password:{minLength:6,maxLength:256}});
    const user = await createUser();
    const {cookie,body} = await login("alice",user.password);
    const change = (newPassword:string) => dispatch("/api/auth/change-password", {
      method:"POST",
      headers:{origin:"https://mail.relead.com.mx","content-type":"application/json",cookie,"x-csrf-token":body.csrfToken!},
      body:JSON.stringify({currentPassword:user.password,newPassword})
    });
    expect((await change("short")).status).toBe(400);
    const six = crypto.randomUUID().slice(0,6);
    expect((await change(six)).status).toBe(200);
    expect((await login("alice",six)).response.status).toBe(200);
  });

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
    const setupRequest = (password = "a".repeat(6)) => dispatch("/api/auth/setup", {
      method: "POST",
      headers: { origin: "https://mail.relead.com.mx", "content-type": "application/json" },
      body: JSON.stringify({ token, password, displayName: "Alice" })
    });
    expect((await setupRequest("short")).status).toBe(400);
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
    await env.WEBMAIL_DB.prepare("UPDATE users SET email='alice@relnets.com' WHERE id=?").bind(user.id).run();
    const recover = (domain = "relnets.com") => dispatch("/api/auth/recovery-code", {
      method: "POST",
      headers: { origin: "https://mail.relead.com.mx", "content-type": "application/json" },
      body: JSON.stringify({ identifier: "alice", code, domain })
    });
    expect((await recover("relead.com.mx")).status).toBe(401);
    const first = await recover();
    expect(first.status).toBe(200);
    await expect(first.json()).resolves.toMatchObject({ ok: true, setupPath: expect.stringContaining("/#/setup?token=") });
    expect((await recover()).status).toBe(401);
  });
});

describe("synthetic MIME delivery through authenticated inline preview", () => {
  it("stores a related image once and checks membership again after revocation", async () => {
    const user = await createUser();
    const mailbox = "ae3c7a10-2de1-4aac-8a6e-7202130e6101";
    const to = "recalc@relead.com.mx";
    const now = new Date().toISOString();
    await env.WEBMAIL_DB.prepare("UPDATE mailbox_provisioning SET status='active', mode='catch_all' WHERE mailbox_id=?").bind(mailbox).run();
    await env.WEBMAIL_DB.prepare("INSERT INTO mailbox_members(mailbox_id,user_id,role,created_at,updated_at) VALUES(?,?,'readonly',?,?)")
      .bind(mailbox,user.id,now,now).run();
    const messageId = "<" + crypto.randomUUID() + "@example.test>";
    const prior = "<" + crypto.randomUUID() + "@example.test>";
    const parent = crypto.randomUUID();
    const other = "ae3c7a10-2de1-4aac-8a6e-7202130e6102";
    for (const [key,box,addr] of [[parent,mailbox,to],[crypto.randomUUID(),other,"other@example.test"]]) {
      await env.WEBMAIL_DB.prepare(`INSERT INTO messages
        (id,mailbox_id,mailbox,direction,sender,envelope_sender,body_key,source_key,message_id,received_at,delivery_status,subject)
        VALUES(?,?,?,'inbound','sender@example.test','sender@example.test','body','raw/inbound/synthetic',?,?,'received','Previous')`)
        .bind(key,box,addr,prior,now).run();
    }
    const image = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";
    const raw = [
      "From: sender@example.test", "To: " + to, "Message-ID: " + messageId,
      "References: "+prior, "In-Reply-To: "+prior,
      "Subject: Synthetic newsletter", "MIME-Version: 1.0",
      'Content-Type: multipart/related; boundary="fixture"', "",
      "--fixture", "Content-Type: text/html; charset=utf-8", "", '<img src="cid:logo@test">',
      "--fixture", "Content-Type: image/png", "Content-ID: <logo@test>",
      'Content-Disposition: inline; filename="logo.png"', "Content-Transfer-Encoding: base64",
      "", image, "--fixture--", ""
    ].join("\r\n");
    for (let i = 0; i < 2; i++) {
      await worker.email({
        from: "sender@example.test", to, rawSize: raw.length, raw: new Response(raw).body!,
        headers: new Headers({"message-id": messageId}),
        async forward() { throw new Error("Unexpected forward"); },
        async reply() { throw new Error("Unexpected reply"); },
        setReject(reason: string) { throw new Error(reason); }
      }, env);
    }
    const rows = await env.WEBMAIL_DB.prepare("SELECT id FROM messages WHERE message_id=?").bind(messageId).all<{id:string}>();
    expect(rows.results).toHaveLength(1);
    const id = rows.results[0].id;
    const { cookie } = await login("alice", user.password);
    const headers = { cookie };
    const response = await dispatch("/api/messages/" + id, {headers});
    expect(response.status).toBe(200);
    const message = await response.json<{html:string; attachments:{id:string; contentId:string}[]}>();
    expect(message.html).toContain("cid:logo@test");
    expect(message).toMatchObject({related:[{id:parent,subject:"Previous"}]});
    await env.WEBMAIL_DB.prepare("UPDATE messages SET is_spam=1 WHERE id=?").bind(parent).run();
    expect(await (await dispatch("/api/messages/"+id,{headers})).json()).toMatchObject({related:[]});
    await env.WEBMAIL_DB.prepare("DELETE FROM messages WHERE message_id=?").bind(prior).run();
    expect(message.attachments).toHaveLength(1);
    expect(message.attachments[0].contentId).toContain("logo@test");
    const path = "/api/messages/" + id + "/inline/" + message.attachments[0].id;
    expect((await dispatch(path)).status).toBe(401);
    const preview = await dispatch(path, {headers});
    expect(preview.status).toBe(200);
    expect(btoa(String.fromCharCode(...new Uint8Array(await preview.arrayBuffer())))).toBe(image);
    await env.WEBMAIL_DB.prepare("DELETE FROM mailbox_members WHERE user_id=?").bind(user.id).run();
    expect((await dispatch(path, {headers})).status).toBe(403);
  });
});

describe("private reader settings", () => {
  const path = "/api/preferences/privacy";
  async function account(name: string, role: "admin" | "user" = "user") {
    const {password} = await createUser({login:name,globalRole:role});
    const {cookie,body} = await login(name,password);
    const read = () => dispatch(path,{headers:{cookie}});
    const save = (data:unknown, csrf = body.csrfToken!, origin = "https://mail.relead.com.mx") =>
      dispatch(path,{method:"PUT",headers:{cookie,origin,"x-csrf-token":csrf,"content-type":"application/json"},body:JSON.stringify(data)});
    return {read,save,password};
  }

  it("keeps profiles per account, including admins, and restores a preference after login", async () => {
    const alice = await account("profile-alice");
    const bob = await account("profile-bob","admin");
    const initial = await alice.read();
    expect(initial.headers.get("cache-control")).toContain("no-store");
    expect(await initial.json()).toEqual({profile:"balanced",revision:0});
    expect((await alice.save({profile:"maximum",revision:0})).status).toBe(200);
    expect(await (await bob.read()).json()).toEqual({profile:"balanced",revision:0});
    expect((await bob.save({profile:"compatibility",revision:0})).status).toBe(200);
    const {cookie} = await login("profile-alice",alice.password);
    expect(await (await dispatch(path,{headers:{cookie}})).json()).toEqual({profile:"maximum",revision:1});
    expect(await (await bob.read()).json()).toEqual({profile:"compatibility",revision:1});
  });

  it("rejects missing auth, CSRF, cross-origin writes, unknown options and overlong requests", async () => {
    expect((await dispatch(path)).status).toBe(401);
    const {read,save} = await account("profile-checks");
    const data = {profile:"maximum",revision:0};
    expect((await save(data,"")).status).toBe(403);
    expect((await save(data,undefined,"https://other.test")).status).toBe(403);
    for (const invalid of [{...data,userId:"someone"}, {...data,sandbox:false}, {...data,profile:"off"}, {...data,revision:-1}]) {
      expect((await save(invalid)).status).toBe(400);
    }
    expect((await save({...data,profile:"x".repeat(600)})).status).toBe(413);
    expect(await (await read()).json()).toEqual({profile:"balanced",revision:0});
  });

  it("prevents stale writes at creation and on update and supports resetting", async () => {
    const {read,save} = await account("profile-version");
    expect((await save({profile:"maximum",revision:0})).status).toBe(200);
    expect((await save({profile:"compatibility",revision:0})).status).toBe(409);
    expect((await save({profile:"balanced",revision:1})).status).toBe(200);
    expect((await save({profile:"compatibility",revision:1})).status).toBe(409);
    expect(await (await read()).json()).toEqual({profile:"balanced",revision:2});
  });
});

describe("account session management", () => {
  const path = "/api/account/sessions";
  type Login = Awaited<ReturnType<typeof login>>;
  const get = (session: Login) => dispatch(path, {headers:{cookie:session.cookie}});
  const post = (session: Login, target: string, csrf = session.body.csrfToken!,
    origin = "https://mail.relead.com.mx") => dispatch(path, {
    method:"POST", headers:{cookie:session.cookie,origin,"x-csrf-token":csrf,"content-type":"application/json"},
    body:JSON.stringify({target})
  });
  const list = async (session: Login) => (await get(session)).json<{
    sessions: {id?:string;current:boolean;device:string}[];
    events: {action:string;at:string}[];
  }>();

  it("shows only active sessions, minimizes device data and scopes security events", async () => {
    const alice = await createUser();
    const bob = await createUser({login:"bob"});
    const current = await login("alice",alice.password);
    const other = await login("bob",bob.password);
    await env.WEBMAIL_DB.prepare("UPDATE sessions SET user_agent=? WHERE user_id=?")
      .bind("private-marker (iPhone) Safari/123",alice.id).run();
    const second = await login("alice",alice.password);
    const stale = await login("alice",alice.password);
    await env.WEBMAIL_DB.prepare("UPDATE sessions SET last_seen_at='2000-01-01T00:00:00.000Z' WHERE token_hash=?")
      .bind(await sha256(stale.cookie.split("=")[1])).run();
    await env.WEBMAIL_DB.prepare("UPDATE sessions SET expires_at='2000-01-01T00:00:00.000Z' WHERE token_hash=?")
      .bind(await sha256(second.cookie.split("=")[1])).run();
    await env.WEBMAIL_DB.prepare(`INSERT INTO audit_logs(id,action,resource_type,resource_id,created_at,metadata_json)
      VALUES(?, 'auth.login_failed','user',?,?,?)`).bind(crypto.randomUUID(),alice.id,new Date().toISOString(),'{"reason":"private-marker"}').run();
    const response = await get(current);
    expect(response.headers.get("cache-control")).toContain("no-store");
    const data = await list(current);
    expect(data.sessions).toHaveLength(1);
    expect(data.sessions[0]).toMatchObject({current:true,device:"Safari · iOS",idleExpiresAt:expect.any(String)});
    expect(data.sessions[0]).not.toHaveProperty("id");
    expect(JSON.stringify(data)).not.toMatch(/private-marker|ip_hash|user_agent|token|metadata|resource_id/i);
    expect(data.events.filter(e => e.action === "auth.login_failed")).toHaveLength(1);
    expect((await list(other)).events.map(e => e.action)).toEqual(["auth.login_succeeded"]);
  });

  it("revokes another login once, keeps this one and records one audit entry", async () => {
    const user = await createUser();
    const current = await login("alice",user.password);
    const other = await login("alice",user.password);
    const target = (await list(current)).sessions.find(item => !item.current)!.id!;
    expect(await (await post(current,target)).json()).toEqual({revoked:1});
    expect((await get(other)).status).toBe(401);
    expect((await post(current,target)).status).toBe(404);
    expect((await list(current)).events.filter(e => e.action === "auth.session_revoked")).toHaveLength(1);
  });

  it("denies unauthenticated, foreign, current, cross-origin and non-CSRF revocations", async () => {
    const user = await createUser({globalRole:"admin"});
    const bob = await createUser({login:"bob"});
    const current = await login("alice",user.password);
    const other = await login("bob",bob.password);
    const rowId = (id:string) => env.WEBMAIL_DB.prepare("SELECT id FROM sessions WHERE user_id=?").bind(id).first<string>("id");
    expect((await dispatch(path)).status).toBe(401);
    expect((await post(current,(await rowId(bob.id))!)).status).toBe(404);
    expect((await post(current,(await rowId(user.id))!)).status).toBe(404);
    expect((await post(current,"others","")).status).toBe(403);
    expect((await post(current,"others",undefined,"https://other.test")).status).toBe(403);
    expect((await post(current,"all")).status).toBe(400);
    expect((await get(other)).status).toBe(200);
    expect((await list(current)).events.some(e => e.action === "auth.session_revoked")).toBe(false);
  });

  it("closes all other sessions without changing the caller or another account", async () => {
    const user = await createUser();
    const bob = await createUser({login:"bob"});
    const current = await login("alice",user.password);
    const second = await login("alice",user.password);
    const third = await login("alice",user.password);
    const foreign = await login("bob",bob.password);
    expect(await (await post(current,"others")).json()).toEqual({revoked:2});
    expect((await get(second)).status).toBe(401);
    expect((await get(third)).status).toBe(401);
    expect((await get(foreign)).status).toBe(200);
    expect(await (await post(current,"others")).json()).toEqual({revoked:0});
    expect((await list(current)).sessions).toHaveLength(1);
  });
});

describe("passkey session boundary", () => {
  it("requires CSRF for enrollment and summaries", async () => {
    const {password} = await createUser();
    const {cookie} = await login("alice",password);
    for (const path of ["/api/account/factor","/api/messages/"+crypto.randomUUID()+"/summary"]) {
      const res=await dispatch(path,{method:"POST",headers:{cookie,origin:"https://mail.relead.com.mx",
        "content-type":"application/json"},body:"{}"});
      expect(res.status).toBe(403);
    }
  });
  it("rejects sessions from legacy inserts and SSO, stale tickets and untrusted origins", async () => {
    const {establishOidcSession} = await import("../src/auth");
    const {id,password} = await createUser();
    const rescue=randomToken();
    const db=env.WEBMAIL_DB;
    await db.prepare("INSERT INTO mail_passkeys VALUES(?,?,?,0,?,?)")
      .bind(id,randomToken(),randomToken(),await sha256(rescue),new Date().toISOString()).run();
    await expect(db.prepare(`INSERT INTO sessions(id,user_id,token_hash,csrf_token_hash,ip_hash,created_at,last_seen_at,expires_at)
      VALUES(?,?,?,?,?,?,?,?)`).bind(crypto.randomUUID(),id,randomToken(),"csrf","ip","a","b","c").run())
      .rejects.toThrow(/Second factor required/);
    const origin="https://mail.relnets.com";
    await db.prepare("INSERT INTO oidc_identities VALUES(?,?,?,?)")
      .bind("test-issuer","test-subject",id,new Date().toISOString()).run();
    await expect(establishOidcSession(new Request(origin),env,id,"test-issuer","test-subject")).rejects.toMatchObject({status:403});
    expect((await login("alice",password)).response.status).toBe(403);
    const post=async(path:string,body:unknown,site=origin)=>{
      const ctx=createExecutionContext();
      const response=await worker.fetch(new Request(origin+"/api/auth/"+path,{method:"POST",
        headers:{origin:site,"content-type":"application/json"},body:JSON.stringify(body)}),env,ctx);
      await waitOnExecutionContext(ctx);
      return response;
    };
    const begin=async()=>{
      const res=await post("login",{identifier:"alice",password});
      expect(res.status).toBe(202);
      expect(res.headers.has("set-cookie")).toBe(false);
      return (await res.json<{ticket:string}>()).ticket;
    };
    const first=await begin();
    const ticket=await begin();
    expect((await post("factor",{ticket:first,recovery:rescue})).status).toBe(403);
    expect((await post("factor",{ticket,recovery:rescue},"https://other.example")).status).toBe(403);
    expect((await post("factor",{ticket,recovery:randomToken()})).status).toBe(403);
    expect((await post("factor",{ticket,recovery:rescue})).status).toBe(403);
    const stale=await begin();
    await db.prepare("UPDATE users SET password_hash=? WHERE id=?").bind(randomToken(),id).run();
    expect((await post("factor",{ticket:stale,recovery:rescue})).status).toBe(403);
    expect(await db.prepare("SELECT count(*) n FROM sessions").first("n")).toBe(0);
    expect(await db.prepare("SELECT count(*) n FROM mail_passkeys").first("n")).toBe(1);
  });
});
