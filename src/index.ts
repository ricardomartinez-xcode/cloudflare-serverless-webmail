import { APP_HTML } from "./ui";
import { storeInboundMessage } from "./inbound";
import {
  deleteMessage,
  getAttachment,
  getMessage,
  listMessages,
  updateMessage
} from "./messages";
import { sendMessage } from "./outbound";
import type { Env } from "./types";
import {
  canonicalMailbox,
  checkSameOrigin,
  currentUser,
  isAdmin,
  json
} from "./utils";

async function handleFetch(request: Request, env: Env): Promise<Response> {
  const url = new URL(request.url);

  if (url.pathname === "/health") {
    return json({ ok: true, service: "serverless-webmail" });
  }

  const user = currentUser(request, env);
  if (!user) {
    return json(
      { error: "Cloudflare Access authentication required" },
      401
    );
  }

  if (!["GET", "HEAD"].includes(request.method) && !checkSameOrigin(request)) {
    return json({ error: "Cross-origin request rejected" }, 403);
  }

  if (url.pathname === "/" || url.pathname === "/index.html") {
    return new Response(APP_HTML, {
      headers: {
        "content-type": "text/html; charset=utf-8",
        "cache-control": "no-store",
        "content-security-policy": "default-src 'self'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src 'self' data:; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
        "referrer-policy": "no-referrer",
        "x-content-type-options": "nosniff",
        "x-frame-options": "DENY"
      }
    });
  }

  if (url.pathname === "/api/session" && request.method === "GET") {
    return json({
      email: user,
      mailbox: canonicalMailbox(user),
      admin: isAdmin(user, env)
    });
  }

  if (url.pathname === "/api/messages" && request.method === "GET") {
    return listMessages(request, env, user);
  }

  const messageMatch = url.pathname.match(/^\/api\/messages\/([a-f0-9-]+)$/i);
  if (messageMatch) {
    const id = messageMatch[1];
    if (request.method === "GET") return getMessage(id, env, user);
    if (request.method === "PATCH") {
      return updateMessage(request, id, env, user);
    }
    if (request.method === "DELETE") {
      return deleteMessage(id, env, user);
    }
  }

  const attachmentMatch = url.pathname.match(
    /^\/api\/attachments\/([a-f0-9-]+)$/i
  );
  if (attachmentMatch && request.method === "GET") {
    return getAttachment(attachmentMatch[1], env, user);
  }

  if (url.pathname === "/api/send" && request.method === "POST") {
    return sendMessage(request, env, user);
  }

  return json({ error: "Not found" }, 404);
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    try {
      return await handleFetch(request, env);
    } catch (error) {
      console.error("request_failed", error);
      return json({ error: "Internal server error" }, 500);
    }
  },

  async email(
    message: ForwardableEmailMessage,
    env: Env
  ): Promise<void> {
    await storeInboundMessage(message, env);
  }
} satisfies ExportedHandler<Env>;
