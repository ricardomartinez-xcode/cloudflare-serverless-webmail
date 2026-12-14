import { routingMode } from "./authorization";
import { canonicalMailbox, HttpError, isDomainAddress } from "./utils";

export interface RoutingMatcher {
  type: "literal" | "all";
  field?: "to";
  value?: string;
}

export interface RoutingAction {
  type: "worker" | "forward" | "drop";
  value?: string[];
}

export interface RoutingRule {
  id: string;
  name?: string;
  enabled: boolean;
  priority?: number;
  source?: string;
  actions: RoutingAction[];
  matchers: RoutingMatcher[];
}

interface ApiEnvelope<T> {
  success?: boolean;
  result?: T;
  errors?: Array<{ code?: number; message?: string }>;
  result_info?: { page?: number; total_pages?: number };
}

interface RequestFailureOptions {
  status?: number;
  code?: number;
  retryable?: boolean;
  uncertain?: boolean;
}

export class EmailRoutingError extends Error {
  readonly status?: number;
  readonly code?: number;
  readonly retryable: boolean;
  readonly uncertain: boolean;

  constructor(message: string, options: RequestFailureOptions = {}) {
    super(message);
    this.name = "EmailRoutingError";
    this.status = options.status;
    this.code = options.code;
    this.retryable = options.retryable === true;
    this.uncertain = options.uncertain === true;
  }

  safeMessage(): string {
    const status = this.status ? `HTTP ${this.status}` : "sin respuesta confirmada";
    const code = this.code ? `, código ${this.code}` : "";
    return `Cloudflare Email Routing falló (${status}${code})`;
  }
}

type Fetcher = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;

function routingConfig(env: Env): { zoneId: string; token: string; workerName: string } {
  const zoneId = env.CLOUDFLARE_ZONE_ID.trim();
  const token = env.CLOUDFLARE_EMAIL_ROUTING_TOKEN?.trim() || "";
  const workerName = env.EMAIL_ROUTING_WORKER_NAME.trim();
  if (!/^[a-f0-9]{32}$/i.test(zoneId) || token.length < 20 || !/^[a-z0-9][a-z0-9_-]{0,62}$/i.test(workerName)) {
    throw new HttpError(
      503,
      "Explicit Email Routing is not configured",
      "email_routing_misconfigured"
    );
  }
  return { zoneId, token, workerName };
}

function rulePayload(rule: RoutingRule, enabled: boolean): Record<string, unknown> {
  return {
    actions: rule.actions,
    matchers: rule.matchers,
    enabled,
    ...(rule.name ? { name: rule.name } : {}),
    ...(Number.isInteger(rule.priority) ? { priority: rule.priority } : {}),
    ...(rule.source ? { source: rule.source } : {})
  };
}

export class CloudflareEmailRoutingClient {
  private readonly config: ReturnType<typeof routingConfig>;

  constructor(
    env: Env,
    private readonly fetcher: Fetcher = fetch
  ) {
    this.config = routingConfig(env);
  }

  private async request<T>(path: string, init: RequestInit = {}): Promise<ApiEnvelope<T>> {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 8000);
    let response: Response;
    try {
      response = await this.fetcher(`https://api.cloudflare.com/client/v4${path}`, {
        ...init,
        headers: {
          authorization: `Bearer ${this.config.token}`,
          "content-type": "application/json",
          ...(init.headers || {})
        },
        redirect: "manual",
        signal: controller.signal
      });
    } catch (error) {
      throw new EmailRoutingError("Email Routing request was not confirmed", {
        retryable: true,
        uncertain: init.method === "POST" || error instanceof DOMException
      });
    } finally {
      clearTimeout(timeout);
    }

    // Workers with the pinned compatibility date reject redirect:"error"
    // before sending. Manual mode never follows; treat redirects as unconfirmed.
    if (response.status >= 300 && response.status < 400) {
      await response.body?.cancel().catch(()=>{});
      throw new EmailRoutingError("Email Routing returned a redirect", {
        status: response.status, retryable: false, uncertain: init.method === "POST"
      });
    }
    let envelope: ApiEnvelope<T> = {};
    try {
      envelope = await response.json<ApiEnvelope<T>>();
    } catch {
      // Only the status and a documented error code are exposed to callers.
    }
    if (!response.ok || envelope.success !== true || envelope.result === undefined) {
      const apiError = envelope.errors?.[0];
      throw new EmailRoutingError("Email Routing API rejected the request", {
        status: response.status,
        code: typeof apiError?.code === "number" ? apiError.code : undefined,
        retryable: response.status === 429 || response.status >= 500,
        uncertain: init.method === "POST" && (response.status === 409 || response.status >= 500)
      });
    }
    return envelope;
  }

  async listRules(): Promise<RoutingRule[]> {
    const rules: RoutingRule[] = [];
    for (let page = 1; page <= 20; page += 1) {
      const envelope = await this.request<RoutingRule[]>(
        `/zones/${this.config.zoneId}/email/routing/rules?page=${page}&per_page=50`
      );
      if (!Array.isArray(envelope.result)) {
        throw new EmailRoutingError("Email Routing returned an invalid rule list");
      }
      rules.push(...envelope.result);
      const totalPages = envelope.result_info?.total_pages || page;
      if (page >= totalPages) break;
      if (page === 20) throw new EmailRoutingError("Email Routing rule list exceeded the safety limit");
    }
    return rules;
  }

  private literalRules(rules: RoutingRule[], address: string): RoutingRule[] {
    const normalized = canonicalMailbox(address);
    return rules.filter((rule) => rule.matchers.some((matcher) =>
      matcher.type === "literal" && matcher.field === "to" &&
      canonicalMailbox(matcher.value || "") === normalized
    ));
  }

  private isCompatible(rule: RoutingRule): boolean {
    return rule.actions.length === 1 && rule.actions[0].type === "worker" &&
      rule.actions[0].value?.length === 1 &&
      rule.actions[0].value[0] === this.config.workerName;
  }

  async setRuleEnabled(rule: RoutingRule, enabled: boolean): Promise<RoutingRule> {
    if (!/^[a-f0-9]{32}$/i.test(rule.id) && !/^[a-f0-9-]{36}$/i.test(rule.id)) {
      throw new EmailRoutingError("Email Routing returned an invalid rule identifier");
    }
    if (rule.source === "wrangler") {
      throw new EmailRoutingError("Wrangler-managed Email Routing rules cannot be changed here");
    }
    const envelope = await this.request<RoutingRule>(
      `/zones/${this.config.zoneId}/email/routing/rules/${rule.id}`,
      { method: "PUT", body: JSON.stringify(rulePayload(rule, enabled)) }
    );
    return envelope.result as RoutingRule;
  }

  private async reconcile(address: string): Promise<RoutingRule | null> {
    const matching = this.literalRules(await this.listRules(), address);
    if (!matching.length) return null;
    if (matching.length > 1) {
      throw new EmailRoutingError("Multiple Email Routing rules match this mailbox");
    }
    const rule = matching[0];
    if (!this.isCompatible(rule)) {
      throw new EmailRoutingError("An Email Routing rule already targets a different action");
    }
    return rule.enabled ? rule : this.setRuleEnabled(rule, true);
  }

  async ensureRule(address: string): Promise<RoutingRule> {
    const normalized = canonicalMailbox(address);
    const existing = await this.reconcile(normalized);
    if (existing) return existing;
    const payload = {
      actions: [{ type: "worker", value: [this.config.workerName] }],
      matchers: [{ type: "literal", field: "to", value: normalized }],
      enabled: true,
      name: `Webmail: ${normalized}`,
      priority: 0,
      source: "api"
    };
    try {
      const envelope = await this.request<RoutingRule>(
        `/zones/${this.config.zoneId}/email/routing/rules`,
        { method: "POST", body: JSON.stringify(payload) }
      );
      return envelope.result as RoutingRule;
    } catch (error) {
      if (error instanceof EmailRoutingError && (error.status === 409 || error.uncertain)) {
        const reconciled = await this.reconcile(normalized);
        if (reconciled) return reconciled;
      }
      throw error;
    }
  }

  async disableRule(ruleId: string, address: string): Promise<RoutingRule | null> {
    const matching = this.literalRules(await this.listRules(), address)
      .filter((rule) => rule.id === ruleId || !ruleId);
    if (!matching.length) return null;
    if (matching.length > 1 || !this.isCompatible(matching[0])) {
      throw new EmailRoutingError("Email Routing rule could not be reconciled safely");
    }
    return matching[0].enabled ? this.setRuleEnabled(matching[0], false) : matching[0];
  }
}

function safeRoutingError(error: unknown): string {
  if (error instanceof EmailRoutingError) return error.safeMessage().slice(0, 300);
  if (error instanceof HttpError) return `${error.code}: ${error.message}`.slice(0, 300);
  return "Cloudflare Email Routing falló (error no detallado)";
}

export async function provisionMailbox(
  env: Env,
  mailboxId: string,
  address: string,
  fetcher: Fetcher = fetch
): Promise<{ status: "active" | "failed"; externalRuleId: string | null; error?: string }> {
  const mode = routingMode(env);
  const now = new Date().toISOString();
  await env.WEBMAIL_DB.prepare(
    `UPDATE mailbox_provisioning
     SET mode = ?, status = 'pending', attempt_count = attempt_count + 1,
         last_error = NULL, updated_at = ?
     WHERE mailbox_id = ? AND provider = 'cloudflare_email_routing'`
  ).bind(mode, now, mailboxId).run();

  if (mode === "catch_all") {
    await env.WEBMAIL_DB.batch([
      env.WEBMAIL_DB.prepare(
        `UPDATE mailbox_provisioning SET status = 'active', updated_at = ?
         WHERE mailbox_id = ? AND provider = 'cloudflare_email_routing'`
      ).bind(now, mailboxId),
      env.WEBMAIL_DB.prepare(
        "UPDATE mailboxes SET status = 'active', updated_at = ?, disabled_at = NULL WHERE id = ?"
      ).bind(now, mailboxId)
    ]);
    return { status: "active", externalRuleId: null };
  }

  try {
    if (!isDomainAddress(address, env.MAIL_DOMAIN)) {
      throw new HttpError(400, "Mailbox domain is invalid", "invalid_mailbox_domain");
    }
    const rule = await new CloudflareEmailRoutingClient(env, fetcher).ensureRule(address);
    await env.WEBMAIL_DB.batch([
      env.WEBMAIL_DB.prepare(
        `UPDATE mailbox_provisioning
         SET status = 'active', external_rule_id = ?, last_error = NULL, updated_at = ?
         WHERE mailbox_id = ? AND provider = 'cloudflare_email_routing'`
      ).bind(rule.id, new Date().toISOString(), mailboxId),
      env.WEBMAIL_DB.prepare(
        "UPDATE mailboxes SET status = 'active', updated_at = ?, disabled_at = NULL WHERE id = ?"
      ).bind(new Date().toISOString(), mailboxId)
    ]);
    return { status: "active", externalRuleId: rule.id };
  } catch (error) {
    const safeError = safeRoutingError(error);
    await env.WEBMAIL_DB.batch([
      env.WEBMAIL_DB.prepare(
        `UPDATE mailbox_provisioning SET status = 'failed', last_error = ?, updated_at = ?
         WHERE mailbox_id = ? AND provider = 'cloudflare_email_routing'`
      ).bind(safeError, new Date().toISOString(), mailboxId),
      env.WEBMAIL_DB.prepare(
        "UPDATE mailboxes SET status = 'failed', updated_at = ? WHERE id = ?"
      ).bind(new Date().toISOString(), mailboxId)
    ]);
    return { status: "failed", externalRuleId: null, error: safeError };
  }
}

export async function disableMailboxRouting(
  env: Env,
  mailboxId: string,
  address: string,
  externalRuleId: string | null,
  fetcher: Fetcher = fetch
): Promise<{ status: "disabled" | "failed"; error?: string }> {
  const now = new Date().toISOString();
  await env.WEBMAIL_DB.prepare(
    "UPDATE mailboxes SET status = 'disabled', disabled_at = ?, updated_at = ? WHERE id = ?"
  ).bind(now, now, mailboxId).run();
  if (routingMode(env) === "catch_all") {
    await env.WEBMAIL_DB.prepare(
      `UPDATE mailbox_provisioning SET status = 'disabled', updated_at = ?
       WHERE mailbox_id = ? AND provider = 'cloudflare_email_routing'`
    ).bind(now, mailboxId).run();
    return { status: "disabled" };
  }
  try {
    await new CloudflareEmailRoutingClient(env, fetcher).disableRule(externalRuleId || "", address);
    await env.WEBMAIL_DB.prepare(
      `UPDATE mailbox_provisioning SET status = 'disabled', last_error = NULL, updated_at = ?
       WHERE mailbox_id = ? AND provider = 'cloudflare_email_routing'`
    ).bind(new Date().toISOString(), mailboxId).run();
    return { status: "disabled" };
  } catch (error) {
    const safeError = safeRoutingError(error);
    await env.WEBMAIL_DB.prepare(
      `UPDATE mailbox_provisioning SET status = 'failed', last_error = ?, updated_at = ?
       WHERE mailbox_id = ? AND provider = 'cloudflare_email_routing'`
    ).bind(safeError, new Date().toISOString(), mailboxId).run();
    return { status: "failed", error: safeError };
  }
}
