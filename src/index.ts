import { storeInboundMessage } from "./inbound";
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
  canonicalMailbox,
  checkSameOrigin,
  currentUser,
  HttpError,
  isAdmin,
  isDomainAddress,
  json
} from "./utils";

const CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self'",
  "img-src 'self' data:",
  "font-src 'self'",
  "connect-src 'self'",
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

  const user = await currentUser(request, env);
  if (!["GET", "HEAD", "OPTIONS"].includes(request.method) && !checkSameOrigin(request)) {
    return json({ error: "Cross-origin request rejected" }, 403);
  }

  if (url.pathname === "/api/session" && request.method === "GET") {
    const mailbox = isDomainAddress(user, env.MAIL_DOMAIN)
      ? canonicalMailbox(user)
      : canonicalMailbox(env.DEFAULT_FROM);
    return json({
      email: user,
      mailbox,
      admin: isAdmin(user, env),
      domain: env.MAIL_DOMAIN
    });
  }

  if (url.pathname === "/api/messages" && request.method === "GET") {
    return listMessages(request, env, user);
  }

  if (
    (url.pathname === "/api/messages/send" || url.pathname === "/api/send") &&
    request.method === "POST"
  ) {
    return sendMessage(request, env, user, ctx);
  }

  const messageMatch = url.pathname.match(/^\/api\/messages\/([a-f0-9-]+)$/i);
  if (messageMatch) {
    const id = messageMatch[1];
    if (request.method === "GET") return getMessage(id, env, user);
    if (request.method === "PATCH") return updateMessage(request, id, env, user);
    if (request.method === "DELETE") return deleteMessage(id, env, user);
    return json({ error: "Method not allowed" }, 405);
  }

  const attachmentMatch = url.pathname.match(/^\/api\/attachments\/([a-f0-9-]+)$/i);
  if (attachmentMatch) {
    if (request.method === "GET") return getAttachment(attachmentMatch[1], env, user);
    return json({ error: "Method not allowed" }, 405);
  }

  if (url.pathname.startsWith("/api/")) return json({ error: "Not found" }, 404);

  const assetResponse = await env.ASSETS.fetch(request);
  const headers = new Headers(assetResponse.headers);
  headers.set(
    "cache-control",
    url.pathname === "/" || url.pathname.endsWith(".html")
      ? "private, no-store"
      : "private, max-age=3600"
  );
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
      if (controller.cron === "17 3 * * *") await cleanupExpiredTrash(env);
    })());
  }
} satisfies ExportedHandler<Env>;
