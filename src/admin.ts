import { AI_DAY_LIMIT, AI_USER_LIMIT, mailAI, summaryAvailable } from "./intelligence";
import { probeImageProxy } from "./image-proxy";
import { smtp2goBudget, smtp2goCycle } from "./smtp2go";
import { readEngineProbe, runEngineProbe } from "./mail-engine";
import type { GlobalRole, MailboxRole, Principal, UserRow } from "./types";
import {
  createSetupToken,
  readJsonObject,
  regenerateRecoveryCodes,
  requestIpHash,
  requireAdmin,
  requireCsrf,
  securityIdentifier,
  setupLink,
  validateLogin,
  validateUserEmail,
  writeAudit
} from "./auth";
import { routingMode, validateLocalPart } from "./authorization";
import { disableMailboxRouting, provisionMailbox } from "./email-routing";
import { HttpError, json } from "./utils";

type UserMutation = {
  login?: unknown;
  email?: unknown;
  displayName?: unknown;
  globalRole?: unknown;
  mustChangePassword?: unknown;
  status?: unknown;
};

type MailboxMutation = {
  loginMode?: unknown;
  localPart?: unknown;
  plusAddressing?: unknown;
  status?: unknown;
};

function now(): string {
  return new Date().toISOString();
}

function displayName(value: unknown): string {
  if (typeof value !== "string") throw new HttpError(400, "Invalid display name", "invalid_display_name");
  const name = value.trim();
  if (name.length < 1 || name.length > 120) {
    throw new HttpError(400, "El nombre debe tener entre 1 y 120 caracteres", "invalid_display_name");
  }
  return name;
}

function globalRole(value: unknown): GlobalRole {
  if (value !== "admin" && value !== "user") {
    throw new HttpError(400, "Invalid global role", "invalid_global_role");
  }
  return value;
}

function mailboxRole(value: unknown): MailboxRole {
  if (value !== "owner" && value !== "member" && value !== "readonly") {
    throw new HttpError(400, "Invalid mailbox role", "invalid_mailbox_role");
  }
  return value;
}

async function ensureNotLastAdmin(
  env: Env,
  target: UserRow,
  nextRole: GlobalRole,
  nextStatus: string
): Promise<void> {
  if (target.global_role !== "admin" || target.status !== "active") return;
  if (nextRole === "admin" && nextStatus === "active") return;
  const result = await env.WEBMAIL_DB.prepare(
    "SELECT COUNT(*) AS total FROM users WHERE global_role = 'admin' AND status = 'active'"
  ).first<{ total: number }>();
  if ((result?.total ?? 0) <= 1) {
    throw new HttpError(409, "No se puede desactivar al último administrador", "last_admin");
  }
}

async function listUsers(request: Request, env: Env): Promise<Response> {
  const query = (new URL(request.url).searchParams.get("q") || "").trim().slice(0, 100);
  const pattern = `%${query.replace(/[\\%_]/g, "\\$&")}%`;
  const result = await env.WEBMAIL_DB.prepare(
    `SELECT
       u.id, u.login, u.email, u.display_name, u.global_role, u.status,
       u.must_change_password, u.failed_login_count, u.locked_until,
       u.last_login_at, u.created_at, u.updated_at, u.disabled_at,
       (SELECT COUNT(*) FROM mailbox_members mm WHERE mm.user_id = u.id) AS mailbox_count,
       (SELECT COUNT(*) FROM sessions s
        WHERE s.user_id = u.id AND s.revoked_at IS NULL AND s.expires_at > ?) AS active_sessions
     FROM users u
     WHERE (? = '' OR u.login LIKE ? ESCAPE '\\' OR u.email LIKE ? ESCAPE '\\'
       OR u.display_name LIKE ? ESCAPE '\\')
     ORDER BY u.created_at DESC
     LIMIT 100`
  ).bind(now(), query, pattern, pattern, pattern).all();
  return json({ users: result.results ?? [] });
}

async function createUser(request: Request, env: Env, principal: Principal): Promise<Response> {
  await requireCsrf(request, principal);
  const body = await readJsonObject<UserMutation>(request);
  const login = validateLogin(body.login);
  const email = validateUserEmail(body.email);
  const name = displayName(body.displayName);
  const role = body.globalRole === undefined ? "user" : globalRole(body.globalRole);
  const id = crypto.randomUUID();
  const timestamp = now();
  try {
    await env.WEBMAIL_DB.prepare(
      `INSERT INTO users
        (id, login, email, display_name, global_role, status, must_change_password,
         created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, 'pending', 1, ?, ?)`
    ).bind(id, login, email, name, role, timestamp, timestamp).run();
  } catch {
    throw new HttpError(409, "Ya existe un usuario con ese login o correo", "user_conflict");
  }
  const setup = await createSetupToken(env, id);
  const ipHash = await requestIpHash(request, env);
  await writeAudit(env, principal.user.id, "admin.user_created", "user", id, {
    login,
    email,
    globalRole: role
  }, ipHash);
  return json({
    user: { id, login, email, displayName: name, globalRole: role, status: "pending" },
    setupLink: setupLink(request, setup.token),
    setupExpiresAt: setup.expiresAt
  }, 201);
}

async function updateUser(
  request: Request,
  env: Env,
  principal: Principal,
  userId: string
): Promise<Response> {
  await requireCsrf(request, principal);
  const body = await readJsonObject<UserMutation>(request);
  const target = await env.WEBMAIL_DB.prepare("SELECT * FROM users WHERE id = ?")
    .bind(userId).first<UserRow>();
  if (!target) throw new HttpError(404, "User not found", "user_not_found");

  const nextRole = body.globalRole === undefined ? target.global_role : globalRole(body.globalRole);
  let requestedStatus = body.status === undefined ? target.status : body.status;
  if (!["active", "pending", "disabled"].includes(String(requestedStatus))) {
    throw new HttpError(400, "Invalid user status", "invalid_user_status");
  }
  if (requestedStatus === "active" && !target.password_hash) requestedStatus = "pending";
  if (userId === principal.user.id && requestedStatus === "disabled") {
    throw new HttpError(409, "No puedes desactivar tu propia cuenta", "self_disable");
  }
  await ensureNotLastAdmin(env, target, nextRole, String(requestedStatus));

  const assignments = ["global_role = ?", "status = ?", "updated_at = ?"];
  const bindings: unknown[] = [nextRole, requestedStatus, now()];
  if (body.displayName !== undefined) {
    assignments.push("display_name = ?");
    bindings.push(displayName(body.displayName));
  }
  if (body.mustChangePassword !== undefined) {
    if (typeof body.mustChangePassword !== "boolean") {
      throw new HttpError(400, "mustChangePassword must be boolean", "invalid_must_change_password");
    }
    assignments.push("must_change_password = ?");
    bindings.push(body.mustChangePassword ? 1 : 0);
  }
  assignments.push("disabled_at = ?");
  bindings.push(requestedStatus === "disabled" ? now() : null);
  bindings.push(userId);
  const statements: D1PreparedStatement[] = [
    env.WEBMAIL_DB.prepare(`UPDATE users SET ${assignments.join(", ")} WHERE id = ?`).bind(...bindings)
  ];
  if (requestedStatus === "disabled") {
    statements.push(
      env.WEBMAIL_DB.prepare(
        "UPDATE sessions SET revoked_at = ?, revocation_reason = 'user_disabled' WHERE user_id = ? AND revoked_at IS NULL"
      ).bind(now(), userId)
    );
  }
  await env.WEBMAIL_DB.batch(statements);
  const ipHash = await requestIpHash(request, env);
  await writeAudit(env, principal.user.id, "admin.user_updated", "user", userId, {
    globalRole: nextRole,
    status: String(requestedStatus)
  }, ipHash);
  return json({ ok: true });
}

async function deleteDisabledUser(request: Request, env: Env, principal: Principal, userId: string): Promise<Response> {
  await requireCsrf(request, principal);
  const body = await readJsonObject<{ confirmation?: unknown }>(request);
  const target = await env.WEBMAIL_DB.prepare("SELECT login, status FROM users WHERE id = ?").bind(userId).first<{login: string; status: string}>();
  if (!target) throw new HttpError(404, "Usuario no encontrado", "user_not_found");
  if (userId === principal.user.id || target.status !== "disabled") throw new HttpError(409, "Solo puedes eliminar usuarios deshabilitados distintos de tu propia cuenta", "user_delete_requires_disabled");
  if (body.confirmation !== target.login) throw new HttpError(400, "Confirma el nombre de usuario", "confirmation_required");
  // Check the predicate again inside the atomic D1 batch, including ownership.
  const guard = `id = ? AND status = 'disabled' AND id != ? AND NOT EXISTS (
    SELECT 1 FROM mailbox_members mm JOIN mailboxes m ON m.id = mm.mailbox_id
    WHERE mm.user_id = users.id AND mm.role = 'owner' AND m.status = 'active' AND m.deleted_at IS NULL
    AND NOT EXISTS (SELECT 1 FROM mailbox_members other JOIN users u ON u.id = other.user_id
      WHERE other.mailbox_id = m.id AND other.role = 'owner' AND u.status = 'active'))`;
  const ipHash = await requestIpHash(request, env);
  const result = await env.WEBMAIL_DB.batch([
    env.WEBMAIL_DB.prepare(`INSERT INTO audit_logs(id,actor_user_id,action,resource_type,resource_id,metadata_json,ip_hash,created_at)
      SELECT ?,?,'admin.user_deleted','user',id,json_object('login',login),?,? FROM users WHERE ${guard}`)
      .bind(crypto.randomUUID(), principal.user.id, ipHash, now(), userId, principal.user.id),
    env.WEBMAIL_DB.prepare(`DELETE FROM users WHERE ${guard}`).bind(userId, principal.user.id)
  ]);
  if (result[0].meta.changes !== 1) throw new HttpError(409, "El usuario cambió de estado o tiene un buzón activo sin otro propietario activo; reasigna el buzón primero", "user_delete_conflict");
  return json({ ok: true });
}

async function hostingSummary(env: Env): Promise<Response> {
  const summary = await env.WEBMAIL_DB.prepare(`SELECT
    (SELECT count(*) FROM users WHERE status='active') AS activeUsers,
    (SELECT count(*) FROM users WHERE status='disabled') AS disabledUsers,
    (SELECT count(*) FROM mailboxes WHERE status='active' AND deleted_at IS NULL) AS activeMailboxes,
    (SELECT count(*) FROM mailboxes WHERE status='disabled' AND deleted_at IS NULL) AS disabledMailboxes,
    (SELECT count(*) FROM messages WHERE mailbox_id IS NOT NULL) AS linkedMessages,
    (SELECT count(*) FROM messages WHERE mailbox_id IS NULL) AS archivedMessages,
    (SELECT coalesce(sum(raw_size),0) FROM messages) AS approximateBytes,
    (SELECT coalesce(sum(attempts),0) FROM mail_ai_usage WHERE day=date('now')) AS aiToday,
    (SELECT coalesce(sum(recipient_count),0) FROM smtp2go_attempts
      WHERE attempted_at >= unixepoch()-86400) AS smtpRecipients24h`).first();
  const services = {
    aiEnabled:summaryAvailable(env), aiBinding:!!mailAI(env),
    aiDayLimit:AI_DAY_LIMIT, aiUserLimit:AI_USER_LIMIT,
    smtpSelected:env.SMTP2GO_ENABLED==="true", smtpCredential:!!env.SMTP2GO_API_KEY,
    cloudflareBinding:!!env.SEND_EMAIL
  };
  return json({ summary, services, domain: env.MAIL_DOMAIN, routingMode: routingMode(env) });
}

async function issueSetupLink(
  request: Request,
  env: Env,
  principal: Principal,
  userId: string
): Promise<Response> {
  await requireCsrf(request, principal);
  await readJsonObject<Record<string, never>>(request);
  const user = await env.WEBMAIL_DB.prepare("SELECT id FROM users WHERE id = ? AND status != 'disabled'")
    .bind(userId).first<{ id: string }>();
  if (!user) throw new HttpError(404, "User not found", "user_not_found");
  const setup = await createSetupToken(env, userId, "password_reset");
  const ipHash = await requestIpHash(request, env);
  await writeAudit(env, principal.user.id, "admin.setup_link_created", "user", userId, {}, ipHash);
  return json({ setupLink: setupLink(request, setup.token), setupExpiresAt: setup.expiresAt });
}

async function revokeUserSessions(
  request: Request,
  env: Env,
  principal: Principal,
  userId: string
): Promise<Response> {
  await requireCsrf(request, principal);
  await readJsonObject<Record<string, never>>(request);
  const timestamp = now();
  const result = await env.WEBMAIL_DB.prepare(
    `UPDATE sessions SET revoked_at = ?, revocation_reason = 'admin_revoked'
     WHERE user_id = ? AND revoked_at IS NULL`
  ).bind(timestamp, userId).run();
  const ipHash = await requestIpHash(request, env);
  await writeAudit(env, principal.user.id, "admin.sessions_revoked", "user", userId, {
    count: result.meta.changes
  }, ipHash);
  return json({ ok: true, revoked: result.meta.changes });
}

async function recoveryCodes(
  request: Request,
  env: Env,
  principal: Principal,
  userId: string
): Promise<Response> {
  await requireCsrf(request, principal);
  await readJsonObject<Record<string, never>>(request);
  const user = await env.WEBMAIL_DB.prepare("SELECT id FROM users WHERE id = ?")
    .bind(userId).first<{ id: string }>();
  if (!user) throw new HttpError(404, "User not found", "user_not_found");
  const ipHash = await requestIpHash(request, env);
  const codes = await regenerateRecoveryCodes(env, userId, principal.user.id, ipHash);
  return json({ codes, warning: "Estos códigos se muestran una sola vez" });
}

async function listMailboxes(request: Request, env: Env): Promise<Response> {
  const query = (new URL(request.url).searchParams.get("q") || "").trim().slice(0, 100);
  const pattern = `%${query.replace(/[\\%_]/g, "\\$&")}%`;
  const result = await env.WEBMAIL_DB.prepare(
    `SELECT
       m.id, m.local_part, m.address, m.status, m.plus_addressing,
       m.created_at, m.updated_at, m.disabled_at, m.deleted_at,
       p.mode AS routing_mode, p.status AS routing_status,
       p.external_rule_id, p.last_error, p.attempt_count,
       (SELECT COUNT(*) FROM mailbox_members mm WHERE mm.mailbox_id = m.id) AS member_count,
       (SELECT COUNT(*) FROM messages msg WHERE msg.mailbox_id = m.id) AS message_count,
       (SELECT COALESCE(SUM(msg.raw_size), 0) FROM messages msg WHERE msg.mailbox_id = m.id) AS approximate_bytes
     FROM mailboxes m
     LEFT JOIN mailbox_provisioning p
       ON p.mailbox_id = m.id AND p.provider = 'cloudflare_email_routing'
     WHERE m.deleted_at IS NULL AND (? = '' OR m.address LIKE ? ESCAPE '\\')
     ORDER BY m.address COLLATE NOCASE
     LIMIT 100`
  ).bind(query, pattern).all();
  return json({ mailboxes: result.results ?? [], routingMode: routingMode(env) });
}

async function insertMailboxRecords(
  env: Env,
  mailboxId: string,
  localPart: string,
  plusAddressing: boolean,
  actorUserId: string,
  assignActorOwner = false
): Promise<string> {
  const address = `${localPart}@${env.MAIL_DOMAIN.trim().toLowerCase()}`;
  const timestamp = now();
  try {
    await env.WEBMAIL_DB.batch([
      env.WEBMAIL_DB.prepare(
        `INSERT INTO mailboxes
          (id, local_part, address, status, plus_addressing, created_by_user_id, created_at, updated_at)
         VALUES (?, ?, ?, 'pending', ?, ?, ?, ?)`
      ).bind(mailboxId, localPart, address, plusAddressing ? 1 : 0, actorUserId, timestamp, timestamp),
      env.WEBMAIL_DB.prepare(
        `INSERT INTO mailbox_provisioning
          (id, mailbox_id, provider, mode, status, attempt_count, created_at, updated_at)
         VALUES (?, ?, 'cloudflare_email_routing', ?, 'pending', 0, ?, ?)`
      ).bind(crypto.randomUUID(), mailboxId, routingMode(env), timestamp, timestamp),
      ...(assignActorOwner ? [env.WEBMAIL_DB.prepare(
        "INSERT INTO mailbox_members(mailbox_id,user_id,role,created_at,updated_at) VALUES (?,?,'owner',?,?)"
      ).bind(mailboxId, actorUserId, timestamp, timestamp)] : [])
    ]);
  } catch {
    throw new HttpError(409, "Ya existe un buzón con esa dirección", "mailbox_conflict");
  }
  return address;
}

async function createMailbox(request: Request, env: Env, principal: Principal): Promise<Response> {
  await requireCsrf(request, principal);
  const body = await readJsonObject<MailboxMutation>(request);
  const localPart = validateLocalPart(body.localPart);
  const plusAddressing = body.plusAddressing === undefined ? true : body.plusAddressing;
  if (typeof plusAddressing !== "boolean") {
    throw new HttpError(400, "plusAddressing must be boolean", "invalid_plus_addressing");
  }
  const id = crypto.randomUUID();
  const address = await insertMailboxRecords(env, id, localPart, plusAddressing, principal.user.id, true);
  const provisioned = await provisionMailbox(env, id, address);
  const ipHash = await requestIpHash(request, env);
  await writeAudit(env, principal.user.id, "admin.mailbox_created", "mailbox", id, {
    address,
    status: provisioned.status,
    routingMode: routingMode(env)
  }, ipHash);
  return json({
    mailbox: { id, address, localPart, plusAddressing, status: provisioned.status },
    provisioning: provisioned
  }, provisioned.status === "active" ? 201 : 202);
}

async function mailboxRecord(env: Env, mailboxId: string) {
  return env.WEBMAIL_DB.prepare(
    `SELECT m.*, p.external_rule_id, p.status AS routing_status
     FROM mailboxes m LEFT JOIN mailbox_provisioning p
       ON p.mailbox_id = m.id AND p.provider = 'cloudflare_email_routing'
     WHERE m.id = ? AND m.deleted_at IS NULL`
  ).bind(mailboxId).first<{
    id: string;
    address: string;
    status: string;
    plus_addressing: number;
    external_rule_id: string | null;
    routing_status: string | null;
  }>();
}

async function updateMailbox(
  request: Request,
  env: Env,
  principal: Principal,
  mailboxId: string
): Promise<Response> {
  await requireCsrf(request, principal);
  const body = await readJsonObject<MailboxMutation>(request);
  const mailbox = await mailboxRecord(env, mailboxId);
  if (!mailbox) throw new HttpError(404, "Mailbox not found", "mailbox_not_found");
  if (body.plusAddressing !== undefined) {
    if (typeof body.plusAddressing !== "boolean") {
      throw new HttpError(400, "plusAddressing must be boolean", "invalid_plus_addressing");
    }
    await env.WEBMAIL_DB.prepare(
      "UPDATE mailboxes SET plus_addressing = ?, updated_at = ? WHERE id = ?"
    ).bind(body.plusAddressing ? 1 : 0, now(), mailboxId).run();
  }
  let result: Awaited<ReturnType<typeof provisionMailbox>> | Awaited<ReturnType<typeof disableMailboxRouting>> | null = null;
  if (body.status !== undefined) {
    if (body.status === "disabled") {
      result = await disableMailboxRouting(
        env,
        mailboxId,
        mailbox.address,
        mailbox.external_rule_id
      );
    } else if (body.status === "active") {
      result = await provisionMailbox(env, mailboxId, mailbox.address);
    } else {
      throw new HttpError(400, "Status must be active or disabled", "invalid_mailbox_status");
    }
  }
  const ipHash = await requestIpHash(request, env);
  await writeAudit(env, principal.user.id, "admin.mailbox_updated", "mailbox", mailboxId, {
    status: typeof body.status === "string" ? body.status : mailbox.status,
    plusAddressing: typeof body.plusAddressing === "boolean" ? body.plusAddressing : mailbox.plus_addressing === 1
  }, ipHash);
  return json({ ok: true, provisioning: result });
}

async function deleteDisabledMailbox(request: Request, env: Env, principal: Principal, mailboxId: string): Promise<Response> {
  await requireCsrf(request, principal);
  const body = await readJsonObject<{ confirmation?: unknown }>(request);
  const mailbox = await mailboxRecord(env, mailboxId);
  if (!mailbox) throw new HttpError(404, "Buzón no encontrado", "mailbox_not_found");
  if (body.confirmation !== mailbox.address) throw new HttpError(400, "Confirma la dirección del buzón", "confirmation_required");
  if (routingMode(env) !== "catch_all" || mailbox.external_rule_id || mailbox.status !== "disabled" || mailbox.routing_status !== "disabled") {
    throw new HttpError(409, "Deshabilita primero el buzón y su enrutamiento. Los buzones con reglas externas requieren revisión manual", "mailbox_delete_requires_disabled");
  }
  const guard = `id = ? AND status = 'disabled' AND deleted_at IS NULL AND EXISTS (
    SELECT 1 FROM mailbox_provisioning p WHERE p.mailbox_id = mailboxes.id AND p.provider = 'cloudflare_email_routing'
    AND p.mode = 'catch_all' AND p.status = 'disabled' AND p.external_rule_id IS NULL)`;
  const ipHash = await requestIpHash(request, env);
  const result = await env.WEBMAIL_DB.batch([
    env.WEBMAIL_DB.prepare(`INSERT INTO audit_logs(id,actor_user_id,action,resource_type,resource_id,metadata_json,ip_hash,created_at)
      SELECT ?,?,'admin.mailbox_deleted','mailbox',id,json_object('address',address,'retainedMessages',(SELECT count(*) FROM messages WHERE mailbox_id=mailboxes.id)),?,? FROM mailboxes WHERE ${guard}`)
      .bind(crypto.randomUUID(), principal.user.id, ipHash, now(), mailboxId),
    env.WEBMAIL_DB.prepare(`UPDATE messages SET mailbox_id=NULL WHERE mailbox_id IN (SELECT id FROM mailboxes WHERE ${guard})`).bind(mailboxId),
    env.WEBMAIL_DB.prepare(`DELETE FROM mailboxes WHERE ${guard}`).bind(mailboxId)
  ]);
  if (result[0].meta.changes !== 1) throw new HttpError(409, "El buzón cambió de estado; vuelve a consultar su configuración", "mailbox_delete_conflict");
  return json({ ok: true, archivedMessages: result[1].meta.changes });
}

async function retryProvisioning(
  request: Request,
  env: Env,
  principal: Principal,
  mailboxId: string
): Promise<Response> {
  await requireCsrf(request, principal);
  await readJsonObject<Record<string, never>>(request);
  const mailbox = await mailboxRecord(env, mailboxId);
  if (!mailbox) throw new HttpError(404, "Mailbox not found", "mailbox_not_found");
  const result = await provisionMailbox(env, mailboxId, mailbox.address);
  const ipHash = await requestIpHash(request, env);
  await writeAudit(env, principal.user.id, "admin.mailbox_provisioning_retried", "mailbox", mailboxId, {
    status: result.status,
    routingMode: routingMode(env)
  }, ipHash);
  return json({ provisioning: result }, result.status === "active" ? 200 : 202);
}

async function setMembership(
  request: Request,
  env: Env,
  principal: Principal,
  mailboxId: string,
  userId: string
): Promise<Response> {
  await requireCsrf(request, principal);
  const body = await readJsonObject<{ role?: unknown }>(request);
  const role = mailboxRole(body.role);
  const timestamp = now();
  try {
    await env.WEBMAIL_DB.prepare(
      `INSERT INTO mailbox_members (mailbox_id, user_id, role, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(mailbox_id, user_id) DO UPDATE SET role = excluded.role, updated_at = excluded.updated_at`
    ).bind(mailboxId, userId, role, timestamp, timestamp).run();
  } catch {
    throw new HttpError(404, "User or mailbox not found", "membership_resource_not_found");
  }
  const ipHash = await requestIpHash(request, env);
  await writeAudit(env, principal.user.id, "admin.mailbox_membership_set", "mailbox", mailboxId, {
    userId,
    role
  }, ipHash);
  return json({ ok: true, role });
}

async function removeMembership(
  request: Request,
  env: Env,
  principal: Principal,
  mailboxId: string,
  userId: string
): Promise<Response> {
  await requireCsrf(request, principal);
  await readJsonObject<Record<string, never>>(request);
  const membership = await env.WEBMAIL_DB.prepare(
    "SELECT role FROM mailbox_members WHERE mailbox_id = ? AND user_id = ?"
  ).bind(mailboxId, userId).first<{ role: MailboxRole }>();
  if (!membership) throw new HttpError(404, "Membership not found", "membership_not_found");
  if (membership.role === "owner") {
    const owners = await env.WEBMAIL_DB.prepare(
      "SELECT COUNT(*) AS total FROM mailbox_members WHERE mailbox_id = ? AND role = 'owner'"
    ).bind(mailboxId).first<{ total: number }>();
    if ((owners?.total ?? 0) <= 1) {
      throw new HttpError(409, "El buzón debe conservar al menos un propietario", "last_mailbox_owner");
    }
  }
  await env.WEBMAIL_DB.prepare(
    "DELETE FROM mailbox_members WHERE mailbox_id = ? AND user_id = ?"
  ).bind(mailboxId, userId).run();
  const ipHash = await requestIpHash(request, env);
  await writeAudit(env, principal.user.id, "admin.mailbox_membership_removed", "mailbox", mailboxId, {
    userId
  }, ipHash);
  return json({ ok: true });
}

async function combinedCreate(request: Request, env: Env, principal: Principal): Promise<Response> {
  await requireCsrf(request, principal);
  const key = request.headers.get("idempotency-key")?.trim() || "";
  if (!/^[A-Za-z0-9._:-]{16,128}$/.test(key)) {
    throw new HttpError(400, "Idempotency-Key is required", "idempotency_key_required");
  }
  const body = await readJsonObject<UserMutation & MailboxMutation>(request);
  const localPart = validateLocalPart(body.localPart);
  const name = displayName(body.displayName);
  const role = body.globalRole === undefined ? "user" : globalRole(body.globalRole);
  const byDomain = body.loginMode === "mailbox";
  if (byDomain ? role !== "user" || body.login !== undefined || body.email !== undefined
               : body.loginMode !== undefined && body.loginMode !== "legacy") {
    throw new HttpError(400, "Modalidad de acceso no válida", "invalid_login_mode");
  }
  const email = validateUserEmail(byDomain ? `${localPart}@${env.MAIL_DOMAIN}` : body.email);
  const login = byDomain ? email : validateLogin(body.login);
  const plusAddressing = body.plusAddressing === undefined ? true : body.plusAddressing;
  if (typeof plusAddressing !== "boolean") {
    throw new HttpError(400, "plusAddressing must be boolean", "invalid_plus_addressing");
  }
  const keyHash = await securityIdentifier(env, "idempotency", `${principal.user.id}:${key}`);
  const existing = await env.WEBMAIL_DB.prepare(
    "SELECT status, result_json, last_error FROM admin_operations WHERE idempotency_key_hash = ?"
  ).bind(keyHash).first<{ status: string; result_json: string; last_error: string | null }>();
  if (existing) {
    return json({
      replay: true,
      status: existing.status,
      resources: JSON.parse(existing.result_json || "{}"),
      error: existing.last_error,
      setupLink: null,
      message: "La operación ya fue procesada; genera un nuevo enlace de configuración si hace falta"
    }, existing.status === "pending" ? 202 : 200);
  }

  const operationId = crypto.randomUUID();
  const userId = crypto.randomUUID();
  const mailboxId = crypto.randomUUID();
  const timestamp = now();
  await env.WEBMAIL_DB.prepare(
    `INSERT INTO admin_operations
      (id, idempotency_key_hash, actor_user_id, operation, status, created_at, updated_at)
     VALUES (?, ?, ?, 'create_user_with_mailbox', 'pending', ?, ?)`
  ).bind(operationId, keyHash, principal.user.id, timestamp, timestamp).run();

  let address = "";
  try {
    address = `${localPart}@${env.MAIL_DOMAIN.trim().toLowerCase()}`;
    await env.WEBMAIL_DB.batch([
      env.WEBMAIL_DB.prepare(
        `INSERT INTO users
          (id, login, email, display_name, global_role, status, must_change_password, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, 'pending', 1, ?, ?)`
      ).bind(userId, login, email, name, role, timestamp, timestamp),
      env.WEBMAIL_DB.prepare(
        `INSERT INTO mailboxes
          (id, local_part, address, status, plus_addressing, created_by_user_id, created_at, updated_at)
         VALUES (?, ?, ?, 'pending', ?, ?, ?, ?)`
      ).bind(mailboxId, localPart, address, plusAddressing ? 1 : 0, principal.user.id, timestamp, timestamp),
      env.WEBMAIL_DB.prepare(
        `INSERT INTO mailbox_provisioning
          (id, mailbox_id, provider, mode, status, attempt_count, created_at, updated_at)
         VALUES (?, ?, 'cloudflare_email_routing', ?, 'pending', 0, ?, ?)`
      ).bind(crypto.randomUUID(), mailboxId, routingMode(env), timestamp, timestamp),
      env.WEBMAIL_DB.prepare(
        `INSERT INTO mailbox_members (mailbox_id, user_id, role, created_at, updated_at)
         VALUES (?, ?, 'owner', ?, ?)`
      ).bind(mailboxId, userId, timestamp, timestamp)
    ]);
  } catch {
    await env.WEBMAIL_DB.prepare(
      "UPDATE admin_operations SET status = 'failed', last_error = 'resource_conflict', updated_at = ? WHERE id = ?"
    ).bind(now(), operationId).run();
    throw new HttpError(409, "El usuario o buzón ya existe", "combined_resource_conflict");
  }

  const setup = await createSetupToken(env, userId);
  const provisioning = await provisionMailbox(env, mailboxId, address);
  const resources = { userId, mailboxId, address };
  await env.WEBMAIL_DB.prepare(
    `UPDATE admin_operations SET status = ?, result_json = ?, last_error = ?, updated_at = ?
     WHERE id = ?`
  ).bind(
    provisioning.status === "active" ? "completed" : "failed",
    JSON.stringify(resources),
    provisioning.error || null,
    now(),
    operationId
  ).run();
  const ipHash = await requestIpHash(request, env);
  await writeAudit(env, principal.user.id, "admin.user_mailbox_created", "admin_operation", operationId, {
    userId,
    mailboxId,
    address,
    provisioningStatus: provisioning.status
  }, ipHash);
  return json({
    operationId,
    status: provisioning.status === "active" ? "completed" : "failed",
    user: { id: userId, login, email, displayName: name, globalRole: role, status: "pending" },
    mailbox: { id: mailboxId, address, role: "owner", status: provisioning.status },
    provisioning,
    setupLink: setupLink(request, setup.token),
    setupExpiresAt: setup.expiresAt
  }, provisioning.status === "active" ? 201 : 202);
}

async function listAudit(request: Request, env: Env): Promise<Response> {
  const url = new URL(request.url);
  const userId = (url.searchParams.get("userId") || "").slice(0, 64);
  const resourceType = (url.searchParams.get("resourceType") || "").slice(0, 80);
  const limit = Math.max(1, Math.min(100, Number(url.searchParams.get("limit") || 50)));
  const result = await env.WEBMAIL_DB.prepare(
    `SELECT a.id, a.actor_user_id, a.action, a.resource_type, a.resource_id,
            a.metadata_json, a.created_at,
            u.login AS actor_login, u.display_name AS actor_display_name
     FROM audit_logs a
     LEFT JOIN users u ON u.id = a.actor_user_id
     WHERE (? = '' OR a.actor_user_id = ? OR a.resource_id = ?)
       AND (? = '' OR a.resource_type = ?)
     ORDER BY a.created_at DESC
     LIMIT ?`
  ).bind(userId, userId, userId, resourceType, resourceType, Math.floor(limit)).all();
  return json({ audit: result.results ?? [] });
}

export async function handleAdminRequest(
  request: Request,
  env: Env,
  principal: Principal
): Promise<Response | null> {
  const path = new URL(request.url).pathname;
  if (!path.startsWith("/api/admin/")) return null;
  requireAdmin(principal);

  if (path === "/api/admin/image-proxy" && request.method==="POST") {
    await requireCsrf(request,principal);
    const result=await probeImageProxy(env);
    return json({...result,checkedAt:Math.floor(Date.now()/1000),
      proxyEnabled:env.MAIL_IMAGE_PROXY_ENABLED==="true",
      approvedHostCount:new Set((env.MAIL_IMAGE_PROXY_HOSTS||"").split(",").map(h=>h.trim().toLowerCase()).filter(Boolean)).size});
  }
  if (path === "/api/admin/smtp2go" && request.method==="POST") {
    await requireCsrf(request,principal);
    if(!env.SMTP2GO_API_KEY)return json({configured:false,enabled:false,cycle:null});
    const now=Math.floor(Date.now()/1000);
    const claimed=await env.WEBMAIL_DB.prepare(
      "INSERT INTO mail_smtp2go_probe(id,attempted_at) VALUES(1,?) ON CONFLICT(id) DO UPDATE SET attempted_at=excluded.attempted_at WHERE attempted_at<=? RETURNING id"
    ).bind(now,now-60).first();
    if(!claimed)return json({error:"Diagnóstico limitado a una vez por minuto."},429);
    const cycle=await smtp2goCycle(env);
    const budget=await smtp2goBudget(env,cycle);
    return json({configured:true,enabled:env.SMTP2GO_ENABLED==="true",cycle,budget},cycle?200:503);
  }
  if (path === "/api/admin/mail-engine" && request.method === "GET") {
    return json({result:await readEngineProbe(env),scanEnabled:env.MAIL_ENGINE_SCAN_ENABLED==="true"});
  }
  if (path === "/api/admin/mail-engine" && request.method === "POST") {
    await requireCsrf(request,principal);
    return json({...await runEngineProbe(env),scanEnabled:env.MAIL_ENGINE_SCAN_ENABLED==="true"});
  }
  if (path === "/api/admin/summary" && request.method === "GET") return hostingSummary(env);
  if (path === "/api/admin/users") {
    if (request.method === "GET") return listUsers(request, env);
    if (request.method === "POST") return createUser(request, env, principal);
  }
  if (path === "/api/admin/mailboxes") {
    if (request.method === "GET") return listMailboxes(request, env);
    if (request.method === "POST") return createMailbox(request, env, principal);
  }
  if (path === "/api/admin/users-with-mailbox" && request.method === "POST") {
    return combinedCreate(request, env, principal);
  }
  if (path === "/api/admin/audit" && request.method === "GET") {
    return listAudit(request, env);
  }

  const userMatch = path.match(/^\/api\/admin\/users\/([a-f0-9-]+)$/i);
  if (userMatch && request.method === "PATCH") return updateUser(request, env, principal, userMatch[1]);
  if (userMatch && request.method === "DELETE") return deleteDisabledUser(request, env, principal, userMatch[1]);
  const setupMatch = path.match(/^\/api\/admin\/users\/([a-f0-9-]+)\/setup-link$/i);
  if (setupMatch && request.method === "POST") return issueSetupLink(request, env, principal, setupMatch[1]);
  const revokeMatch = path.match(/^\/api\/admin\/users\/([a-f0-9-]+)\/sessions\/revoke$/i);
  if (revokeMatch && request.method === "POST") return revokeUserSessions(request, env, principal, revokeMatch[1]);
  const codesMatch = path.match(/^\/api\/admin\/users\/([a-f0-9-]+)\/recovery-codes$/i);
  if (codesMatch && request.method === "POST") return recoveryCodes(request, env, principal, codesMatch[1]);

  const mailboxMatch = path.match(/^\/api\/admin\/mailboxes\/([a-f0-9-]+)$/i);
  if (mailboxMatch && request.method === "DELETE") return deleteDisabledMailbox(request, env, principal, mailboxMatch[1]);
  if (mailboxMatch && request.method === "PATCH") {
    return updateMailbox(request, env, principal, mailboxMatch[1]);
  }
  const retryMatch = path.match(/^\/api\/admin\/mailboxes\/([a-f0-9-]+)\/provisioning\/retry$/i);
  if (retryMatch && request.method === "POST") {
    return retryProvisioning(request, env, principal, retryMatch[1]);
  }
  const memberMatch = path.match(
    /^\/api\/admin\/mailboxes\/([a-f0-9-]+)\/members\/([a-f0-9-]+)$/i
  );
  if (memberMatch) {
    if (request.method === "PUT") {
      return setMembership(request, env, principal, memberMatch[1], memberMatch[2]);
    }
    if (request.method === "DELETE") {
      return removeMembership(request, env, principal, memberMatch[1], memberMatch[2]);
    }
  }
  throw new HttpError(404, "Not found", "admin_route_not_found");
}
