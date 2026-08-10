import { storeInboundMessage } from "./inbound";
import {
  authenticateRequest,
  cleanupAuthRecords,
  handleAuthenticatedAuth,
  handlePublicAuth,
  isPublicAuthPath,
  requireCsrf
} from "./auth";
import { handleAdminRequest } from "./admin";
import {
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
  "img-src 'self' data:",
  "font-src 'self'",
  "connect-src 'self' https://challenges.cloudflare.com",
  "frame-src https://challenges.cloudflare.com",
  "media-src 'none'",
  "object-src 'none'",
  "frame-ancestors 'none'",
  "base-uri 'none'",
  "form-action 'self'"
].join("; ");

function withSecurityHeaders(response: Response, request: Request): Response {
  const headers = new Headers(response.headers);
  headers.set("content-security-policy", CSP);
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
    return json({ ok: true, service: "serverless-webmail" });
  }

  if (url.pathname === "/api/auth/config" && request.method === "GET") {
    return json({
      turnstile: {
        enabled: String(env.AUTH_TURNSTILE_ENABLED) === "true",
        siteKey: String(env.AUTH_TURNSTILE_ENABLED) === "true" ? env.TURNSTILE_SITE_KEY : ""
      },
      password: { minLength: 6, maxLength: 256 }
    });
  }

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
      return await handleAdminRequest(request, env, principal) ?? json({ error: "Not found" }, 404);
    }

    if (!["GET", "HEAD", "OPTIONS"].includes(request.method)) {
      await requireCsrf(request, principal);
    }

    if (url.pathname === "/api/messages" && request.method === "GET") {
      return listMessages(request, env, principal);
    }

    if (
      (url.pathname === "/api/messages/send" || url.pathname === "/api/send") &&
      request.method === "POST"
    ) {
      return sendMessage(request, env, principal, ctx);
    }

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

    const attachmentMatch = url.pathname.match(/^\/api\/attachments\/([a-f0-9-]+)$/i);
    if (attachmentMatch) {
      if (request.method === "GET") return getAttachment(attachmentMatch[1], env, principal);
      return json({ error: "Method not allowed" }, 405);
    }

    return json({ error: "Not found" }, 404);
  }

  const assetResponse = await env.ASSETS.fetch(request);
  const headers = new Headers(assetResponse.headers);
  const isHtml = url.pathname === "/" || url.pathname.endsWith(".html");
  headers.set("cache-control", isHtml ? "private, no-store" : "private, max-age=3600");

  if (isHtml && assetResponse.ok) {
    const html = (await assetResponse.text())
      .replaceAll('minlength="12"', 'minlength="6"')
      .replace("Entre 12 y 256 caracteres.", "Entre 6 y 256 caracteres.");
    return new Response(html, {
      status: assetResponse.status,
      statusText: assetResponse.statusText,
      headers
    });
  }

  return new Response(assetResponse.body, {
    status: assetResponse.status,
    statusText: assetResponse.statusText,
    headers
  });
}

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    try {
      return withSecurityHeaders(await handleFetch(request, env, ctx), request);
    } catch (error) {
      if (error instanceof HttpError) {
        return withSecurityHeaders(json({ error: error.message, code: error.code }, error.status), request);
      }
      console.error("request_failed", {
        method: request.method,
        path: new URL(request.url).pathname,
        reason: error instanceof Error ? error.name : "unknown"
      });
      return withSecurityHeaders(json({ error: "Internal server error" }, 500), request);
    }
  },

  async email(message: ForwardableEmailMessage, env: Env): Promise<void> {
    await storeInboundMessage(message, env);
  },

  async scheduled(
    controller: ScheduledController,
    env: Env,
    ctx: ExecutionContext
  ): Promise<void> {
    ctx.waitUntil((async () => {
      await reconcileAcceptedOutbox(env);
      if (controller.cron === "17 3 * * *") {
        await cleanupExpiredTrash(env);
        await cleanupAuthRecords(env);
      }
    })());
  }
} satisfies ExportedHandler<Env>;
