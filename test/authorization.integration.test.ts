import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { requireMailboxRole, resolveActiveRecipient } from "../src/authorization";
import { listMessages, bulkUpdateMessages } from "../src/messages";
import type { MailboxRole, Principal } from "../src/types";

const firstMailbox = "ae3c7a10-2de1-4aac-8a6e-7202130e6101";
const secondMailbox = "ae3c7a10-2de1-4aac-8a6e-7202130e6102";

function principal(userId: string, globalRole: "admin" | "user" = "user"): Principal {
  return {
    sessionId: crypto.randomUUID(),
    sessionExpiresAt: new Date(Date.now() + 60_000).toISOString(),
    csrfTokenHash: "unused",
    ipHash: "test-ip",
    user: {
      id: userId,
      login: "tester",
      email: "tester@example.com",
      displayName: "Tester",
      globalRole,
      status: "active",
      mustChangePassword: false
    },
    mailboxes: []
  };
}

async function insertUser(login: string): Promise<string> {
  const id = crypto.randomUUID();
  const timestamp = new Date().toISOString();
  await env.WEBMAIL_DB.prepare(
    `INSERT INTO users
      (id, login, email, display_name, global_role, status, must_change_password, created_at, updated_at)
     VALUES (?, ?, ?, ?, 'user', 'active', 0, ?, ?)`
  ).bind(id, login, `${login}@example.com`, login, timestamp, timestamp).run();
  return id;
}

async function membership(userId: string, mailboxId: string, role: MailboxRole): Promise<void> {
  const timestamp = new Date().toISOString();
  await env.WEBMAIL_DB.prepare(
    "INSERT INTO mailbox_members (mailbox_id, user_id, role, created_at, updated_at) VALUES (?, ?, ?, ?, ?)"
  ).bind(mailboxId, userId, role, timestamp, timestamp).run();
}

beforeEach(async () => {
  await env.WEBMAIL_DB.batch([
    env.WEBMAIL_DB.prepare("DELETE FROM mailbox_members"),
    env.WEBMAIL_DB.prepare("DELETE FROM sessions"),
    env.WEBMAIL_DB.prepare("DELETE FROM recovery_codes"),
    env.WEBMAIL_DB.prepare("DELETE FROM recovery_tokens"),
    env.WEBMAIL_DB.prepare("DELETE FROM audit_logs"),
    env.WEBMAIL_DB.prepare("DELETE FROM login_attempts"),
    env.WEBMAIL_DB.prepare("DELETE FROM users"),
    env.WEBMAIL_DB.prepare(
      "UPDATE mailboxes SET status = 'active', disabled_at = NULL, deleted_at = NULL"
    ),
    env.WEBMAIL_DB.prepare(
      "UPDATE mailbox_provisioning SET mode = 'catch_all', status = 'active', last_error = NULL"
    )
  ]);
});

describe("deny-by-default mailbox authorization", () => {
  it("denies a user without membership and does not give global admins a mail-content bypass", async () => {
    const userId = await insertUser("nomember");
    await expect(requireMailboxRole(env, principal(userId), firstMailbox, ["owner", "member", "readonly"]))
      .rejects.toMatchObject({ status: 403, code: "mailbox_forbidden" });
    await expect(requireMailboxRole(env, principal(userId, "admin"), firstMailbox, ["owner", "member", "readonly"]))
      .rejects.toMatchObject({ status: 403, code: "mailbox_forbidden" });
  });

  it("lets readonly users read but not send, while members may send", async () => {
    const readonlyUser = await insertUser("readonly");
    await membership(readonlyUser, firstMailbox, "readonly");
    await expect(requireMailboxRole(env, principal(readonlyUser), firstMailbox, ["owner", "member", "readonly"]))
      .resolves.toMatchObject({ role: "readonly" });
    await expect(requireMailboxRole(env, principal(readonlyUser), firstMailbox, ["owner", "member"]))
      .rejects.toMatchObject({ status: 403 });

    const memberUser = await insertUser("member");
    await membership(memberUser, firstMailbox, "member");
    await expect(requireMailboxRole(env, principal(memberUser), firstMailbox, ["owner", "member"]))
      .resolves.toMatchObject({ role: "member" });
  });

  it("rejects a forged mailboxId even when the user owns a different mailbox", async () => {
    const userId = await insertUser("owner");
    await membership(userId, firstMailbox, "owner");
    const response = await listMessages(
      new Request(`https://mail.relead.com.mx/api/messages?mailboxId=${secondMailbox}`),
      env,
      principal(userId)
    ).catch((error) => error);
    expect(response).toMatchObject({ status: 403, code: "mailbox_forbidden" });
  });

  it("denies operational access when the mailbox or provisioning is not active", async () => {
    const userId = await insertUser("inactive");
    await membership(userId, firstMailbox, "owner");
    await env.WEBMAIL_DB.prepare("UPDATE mailboxes SET status = 'disabled' WHERE id = ?")
      .bind(firstMailbox).run();
    await expect(requireMailboxRole(env, principal(userId), firstMailbox, ["owner"]))
      .rejects.toMatchObject({ status: 409, code: "mailbox_unavailable" });
  });
});

describe("catch-all recipient resolution", () => {
  it("accepts only an active D1 mailbox and resolves enabled plus addressing", async () => {
    await expect(resolveActiveRecipient(env, "recalc@relead.com.mx"))
      .resolves.toMatchObject({ id: firstMailbox, address: "recalc@relead.com.mx" });
    await expect(resolveActiveRecipient(env, "recalc+orders@relead.com.mx"))
      .resolves.toMatchObject({ id: firstMailbox, address: "recalc@relead.com.mx" });
    await expect(resolveActiveRecipient(env, "unknown@relead.com.mx")).resolves.toBeNull();
    await expect(resolveActiveRecipient(env, "recalc@example.com")).resolves.toBeNull();
  });

  it("rejects plus addressing when disabled and rejects disabled mailboxes", async () => {
    await env.WEBMAIL_DB.prepare("UPDATE mailboxes SET plus_addressing = 0 WHERE id = ?")
      .bind(firstMailbox).run();
    await expect(resolveActiveRecipient(env, "recalc+orders@relead.com.mx")).resolves.toBeNull();
    await env.WEBMAIL_DB.prepare("UPDATE mailboxes SET status = 'disabled' WHERE id = ?")
      .bind(firstMailbox).run();
    await expect(resolveActiveRecipient(env, "recalc@relead.com.mx")).resolves.toBeNull();
  });
});

describe("bulk message actions", () => {
  it("moves and restores multiple messages, validates all IDs, and denies readonly users", async () => {
    const owner = await insertUser("bulk-owner"), reader = await insertUser("bulk-reader");
    await membership(owner, firstMailbox, "owner");
    await membership(reader, firstMailbox, "readonly");
    const ids: string[] = [crypto.randomUUID(),crypto.randomUUID(),crypto.randomUUID()];
    for (const [i,id] of ids.entries()) {
      await env.WEBMAIL_DB.prepare(`INSERT INTO messages(id,mailbox_id,mailbox,direction,sender,envelope_sender,body_key,received_at,delivery_status)
        VALUES(?,?,?,'inbound','test@example.com','test@example.com','test-body',?,'received')`)
        .bind(id,i===2?secondMailbox:firstMailbox,i===2?"other@example.com":"recalc@relead.com.mx",new Date().toISOString()).run();
    }
    const run = (action:string, selection=ids.slice(0,2), user=owner) => bulkUpdateMessages(new Request("https://mail.relnets.com/api/messages/bulk",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({mailboxId:firstMailbox,ids:selection,action})}),env,principal(user));
    const list = async (folder:string) => (await listMessages(new Request(`https://mail.relnets.com/api/messages?mailboxId=${firstMailbox}&folder=${folder}`),env,principal(owner))).json<{messages:{id:string,isRead:boolean,isSpam:boolean}[],counts:{spam:number}}>();
    try {
      await expect(run("read",[ids[0],ids[2]])).rejects.toMatchObject({status:409});
      expect((await list("inbox")).messages.filter(m=>ids.includes(m.id)).every(m=>!m.isRead)).toBe(true);
      await expect(run("spam",ids.slice(0,2),reader)).rejects.toMatchObject({status:403});
      expect((await run("read")).status).toBe(200);
      expect((await list("inbox")).messages.filter(m=>ids.includes(m.id)).every(m=>m.isRead)).toBe(true);
      expect((await run("unread")).status).toBe(200);
      expect((await run("spam")).status).toBe(200);
      expect((await list("inbox")).messages.some(m=>ids.includes(m.id))).toBe(false);
      expect((await list("spam")).messages.filter(m=>ids.includes(m.id))).toHaveLength(2);
      expect((await run("trash")).status).toBe(200);
      expect((await list("trash")).messages.filter(m=>ids.includes(m.id))).toHaveLength(2);
      expect((await run("restore")).status).toBe(200);
      expect((await list("spam")).messages.filter(m=>ids.includes(m.id))).toHaveLength(2);
      expect((await run("notspam")).status).toBe(200);
      expect((await list("inbox")).messages.filter(m=>ids.includes(m.id))).toHaveLength(2);
    } finally { for (const id of ids) await env.WEBMAIL_DB.prepare("DELETE FROM messages WHERE id=?").bind(id).run(); }
  });
});
