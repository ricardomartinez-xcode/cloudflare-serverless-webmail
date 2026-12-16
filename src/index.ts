import { MIN_PASSWORD_LENGTH, MAX_PASSWORD_LENGTH } from "./security";
import { nativeSignup, nativeDomains } from "./native-signup";
import { mailDomains } from "./domains";
import { imageProxy } from "./image-proxy";
import { runEngineProbe } from "./mail-engine";
import { retryQuarantine } from "./mail-quarantine";
import { summarize } from "./intelligence";
import { accountSessions } from "./account-sessions";
import { storeInboundMessage } from "./inbound";
import { importEml } from "./mail-import";
import { privacyPreferences } from "./privacy";
import {
  authenticateRequest,
  cleanupAuthRecords,
  handleAuthenticatedAuth,
  manageFactor,
  handlePublicAuth,
  isPublicAuthPath,
  requireCsrf
} from "./auth";
import { handleAdminRequest } from "./admin";
import { accountOidc, handleOidcRequest, oidcAvailable } from "./oidc";
import { signupDomains } from "./tenant-signup";
import {
  bulkUpdateMessages,
  deleteMessage,
  getAttachment,
  getMessage,
  listMessages,
  updateMessage
} from "./messages";
import { reconcileAcceptedOutbox, sendMessage } from "./outbound";
import { cleanupExpiredTrash } from "./retention";
import {
  HttpError,
  json
} from "./utils";

const CSP = [
  "default-src 'self'",
  "script-src 'self' https://challenges.cloudflare.com",
  "style-src 'self'",
  // srcdoc inherits the parent CSP; the isolated mail reader permits HTTPS images.
  "img-src 'self' https: data:",
  "font-src 'self'",
  "connect-src 'self' https://challenges.cloudflare.com",
  "frame-src https://challenges.cloudflare.com",
  "media-src 'none'",
  "object-src 'none'",
  "frame-ancestors 'none'",
  "base-uri 'none'",
  "form-action 'self'"
].join("; ");

function domainFromAddress(address: string): string {
  const normalized = String(address || "").trim().toLowerCase();
  const at = normalized.lastIndexOf("@");
  return at > 0 ? normalized.slice(at + 1) : "";
}

function scopedMailDomain(env: Env, domain: string): Env {
  const proxy = new Proxy(env as unknown as Record<PropertyKey, unknown>, {
    get(target, property, receiver) {
      if (property === "MAIL_DOMAIN") return domain;
      return Reflect.get(target, property, receiver);
    }
  });
  return proxy as unknown as Env;
}

function requireAllowedDomain(env: Env, value: unknown): string {
  const domain = String(value || env.MAIL_DOMAIN || "").trim().toLowerCase();
  const allowed = mailDomains(env);
  if (!domain || !allowed.includes(domain)) {
    throw new HttpError(400, "Dominio de correo no permitido", "invalid_mail_domain");
  }
  return domain;
}

async function adminEnv(request: Request, env: Env): Promise<Env> {
  const url = new URL(request.url);
  const createsMailbox =
    request.method === "POST" &&
    (url.pathname === "/api/admin/mailboxes" || url.pathname === "/api/admin/users-with-mailbox");
  if (!createsMailbox) return env;

  let body: Record<string, unknown> = {};
  try {
    body = (await request.clone().json()) as Record<string, unknown>;
  } catch {
    return env;
  }
  const domain = requireAllowedDomain(env, body.domain);
  return scopedMailDomain(env, domain);
}

function withSecurityHeaders(response: Response, request: Request, env:Env): Response {
  const headers = new Headers(response.headers);
  headers.set("content-security-policy", env.MAIL_IMAGE_PROXY_ENABLED==="true" ? CSP.replace("img-src 'self' https: data:", "img-src 'self' data:") : CSP);
  headers.set("cross-origin-opener-policy", "same-origin");
  headers.set("cross-origin-resource-policy", "same-origin");
  headers.set("permissions-policy", "camera=(), microphone=(), geolocation=(), payment=()");
  headers.set("referrer-policy", "no-referrer");
  headers.set("x-content-type-options", "nosniff");
  headers.set("x-frame-options", "DENY");
  if (new URL(request.url).protocol === "https:") {
    headers.set("strict-transport-security", "max-age=31536000; includeSubDomains");
  }
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers
  });
}

async function handleFetch(
  request: Request,
  env: Env,
  ctx: ExecutionContext
): Promise<Response> {
  const url = new URL(request.url);

  if (url.pathname === "/health" && request.method === "GET") {
    return json({ ok: true, service: "serverless-webmail", brand: "Mail RelNets", mailDomains: mailDomains(env) });
  }

  if (url.pathname === "/api/auth/config" && request.method === "GET") {
    const individual = nativeDomains(env);
    return json({
      individual: {domains:individual,siteKey:individual.length ? env.TURNSTILE_SITE_KEY : ""},
      turnstile: {
        enabled: String(env.AUTH_TURNSTILE_ENABLED) === "true",
        siteKey: String(env.AUTH_TURNSTILE_ENABLED) === "true" ? env.TURNSTILE_SITE_KEY : ""
      },
      password: { minLength: MIN_PASSWORD_LENGTH, maxLength: MAX_PASSWORD_LENGTH },
      sso: { enabled: oidcAvailable(env), provider: "Relnets Keycloak" },
      signup: { domains: oidcAvailable(env) ? signupDomains(env) : [] },
      mailDomains: mailDomains(env),
      brand: "Mail RelNets"
    });
  }

  if (url.pathname === "/api/auth/signup") return nativeSignup(request,env);
  const oidcResponse = await handleOidcRequest(request, env);
  if (oidcResponse) return oidcResponse;

  if (isPublicAuthPath(url.pathname)) {
    const response = await handlePublicAuth(request, env);
    return response ?? json({ error: "Method not allowed" }, 405);
  }

  if (url.pathname.startsWith("/api/")) {
    const principal = await authenticateRequest(request, env);
    const authResponse = await handleAuthenticatedAuth(request, env, principal);
    if (authResponse) return authResponse;

    if (principal.user.mustChangePassword) {
      throw new HttpError(403, "Password change required", "password_change_required");
    }

    if (url.pathname.startsWith("/api/admin/")) {
      const effectiveEnv = await adminEnv(request, env);
      return await handleAdminRequest(request, effectiveEnv, principal) ?? json({ error: "Not found" }, 404);
    }

    if (!["GET", "HEAD", "OPTIONS"].includes(request.method)) {
      await requireCsrf(request, principal);
    }

    if (url.pathname === "/api/account/oidc") return accountOidc(request,env,principal);
    if (url.pathname === "/api/account/factor") return manageFactor(request,env,principal);

    if (url.pathname === "/api/account/sessions") {
      return accountSessions(request, env, principal);
    }

    if (url.pathname === "/api/preferences/privacy") {
      return privacyPreferences(request, env, principal);
    }

    if (url.pathname === "/api/messages/import" && request.method === "POST") return importEml(request,env,principal);

    if (url.pathname === "/api/messages" && request.method === "GET") {
      return listMessages(request, env, principal);
    }

    if (
      (url.pathname === "/api/messages/send" || url.pathname === "/api/send") &&
      request.method === "POST"
    ) {
      return sendMessage(request, env, principal, ctx);
    }

    if (url.pathname === "/api/messages/bulk" && request.method === "POST") {
      if (!(request.headers.get("content-type") || "").toLowerCase().startsWith("application/json")) return json({error:"application/json is required"},415);
      return bulkUpdateMessages(request, env, principal);
    }

    const summary = url.pathname.match(/^\/api\/messages\/([a-f0-9-]{36})\/summary$/i);
    if (summary && request.method === "POST") return summarize(request,env,principal,summary[1]);

    const messageMatch = url.pathname.match(/^\/api\/messages\/([a-f0-9-]+)$/i);
    if (messageMatch) {
      const id = messageMatch[1];
      if (request.method === "GET") return getMessage(id, env, principal);
      if (request.method === "PATCH") {
        const contentType = request.headers.get("content-type") || "";
        if (!contentType.toLowerCase().startsWith("application/json")) {
          return json({ error: "application/json is required" }, 415);
        }
        return updateMessage(request, id, env, principal);
      }
      if (request.method === "DELETE") return deleteMessage(id, env, principal);
      return json({ error: "Method not allowed" }, 405);
    }

    const proxyMatch = url.pathname.match(/^\/api\/messages\/([a-f0-9-]+)\/remote-image$/i);
    if (proxyMatch && request.method==="POST") return imageProxy(request,proxyMatch[1],env,principal);

    const inlineMatch = url.pathname.match(/^\/api\/messages\/([a-f0-9-]+)\/inline\/([a-f0-9-]+)$/i);
    if (inlineMatch) {
      if (request.method !== "GET") return json({ error: "Method not allowed" }, 405);
      return getAttachment(inlineMatch[2], env, principal, inlineMatch[1]);
    }

    const attachmentMatch = url.pathname.match(/^\/api\/attachments\/([a-f0-9-]+)$/i);
    if (attachmentMatch) {
      if (request.method === "GET") return getAttachment(attachmentMatch[1], env, principal);
      return json({ error: "Method not allowed" }, 405);
    }

    return json({ error: "Not found" }, 404);
  }

  const assetResponse = await env.ASSETS.fetch(request);
  const headers = new Headers(assetResponse.headers);
  const isHtml = headers.get("content-type")?.toLowerCase().startsWith("text/html") || url.pathname === "/" || url.pathname.endsWith(".html");
  headers.set("cache-control", isHtml ? "private, no-store, no-transform" : "private, max-age=3600");

  return new Response(assetResponse.body, {
    status: assetResponse.status,
    statusText: assetResponse.statusText,
    headers
  });
}

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    try {
      return withSecurityHeaders(await handleFetch(request, env, ctx), request, env);
    } catch (error) {
      if (error instanceof HttpError) {
        return withSecurityHeaders(json({ error: error.message, code: error.code }, error.status), request, env);
      }
      console.error("request_failed");
      return withSecurityHeaders(json({ error: "Internal server error" }, 500), request, env);
    }
  },

  async email(message: ForwardableEmailMessage, env: Env): Promise<void> {
    const domain = domainFromAddress(message.to);
    const allowed = mailDomains(env);
    if (!allowed.includes(domain)) {
      message.setReject("Unknown mailbox domain");
      return;
    }
    await storeInboundMessage(message, scopedMailDomain(env, domain));
  },

  async scheduled(
    controller: ScheduledController,
    env: Env,
    ctx: ExecutionContext
  ): Promise<void> {
    ctx.waitUntil((async () => {
      await reconcileAcceptedOutbox(env);
      if (controller.cron === "*/15 * * * *") {
        if (env.MAIL_ENGINE_PROBE_ENABLED === "true") await runEngineProbe(env,86400).catch(()=>{console.error("mail_engine_probe_failed");});
        await retryQuarantine(env).catch(()=>{console.error("mail_engine_retry_failed");});
      }
      if (controller.cron === "17 3 * * *") {
        await cleanupExpiredTrash(env);
        await cleanupAuthRecords(env);
      }
    })());
  }
} satisfies ExportedHandler<Env>;
