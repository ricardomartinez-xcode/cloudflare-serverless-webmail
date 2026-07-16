import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { requireMailboxRole, resolveActiveRecipient } from "../src/authorization";
import { listMessages } from "../src/messages";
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
