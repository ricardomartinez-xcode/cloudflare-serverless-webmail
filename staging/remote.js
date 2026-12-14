// Separate deployment. Do not expose inbound, scheduled, signup or send handlers.
import mail from "../src/index";

const blocked = () => new Response(null, {status:404, headers:{"Cache-Control":"no-store"}});
const allowed = new Set(["/", "/health", "/api/auth/config", "/api/auth/session", "/api/messages",
  "/api/preferences/privacy", "/api/account/sessions", "/reader.js", "/assistant.js", "/app.js", "/styles.css",
  "/hosting.js", "/hosting.css", "/purify.min.js", "/attachments.js", "/protection.js", "/openpgp-6.3.3.mjs", "/api/account/factor"]);

export default {
  async fetch(request, env, ctx) {
    const {pathname, search} = new URL(request.url);
    const assetVersion = /\.(?:js|css)$/.test(pathname) && /^\?v=[a-z0-9.]{1,24}$/.test(search);
    if ((search && !assetVersion) || env.MAIL_DOMAIN !== "mailbox.test" || env.SEND_EMAIL ||
        env.SMTP2GO_ENABLED !== "false" || env.MAIL_SIGNUP_ENABLED !== "false" ||
        env.OIDC_ENABLED !== "false" || !env.STAGE_PROBE || env.STAGE_PROBE.length < 40) return blocked();
    const encode = text => new TextEncoder().encode(text);
    const supplied = encode(request.headers.get("Authorization") || "");
    const expected = encode("Bearer " + env.STAGE_PROBE);
    if (supplied.length !== expected.length || !crypto.subtle.timingSafeEqual(supplied, expected)) return blocked();
    if (request.method === "GET" && pathname === "/storage-check") {
      const row = await env.WEBMAIL_DB.prepare("SELECT COUNT(*) AS n FROM d1_migrations").first();
      const object = await env.MAIL_STORE.head("check.bin");
      return Response.json({migrations:row.n, bytes:object?.size}, {headers:{"Cache-Control":"no-store"}});
    }
    if (!(request.method === "GET" && allowed.has(pathname)) &&
        !(request.method === "POST" && ["/api/auth/login", "/api/auth/factor", "/api/account/factor"].includes(pathname))) return blocked();
    const clean = new Request(request);
    clean.headers.delete("Authorization");
    const response = await mail.fetch(clean, env, ctx);
    const result = new Response(response.body, response);
    result.headers.set("Cache-Control", "private, no-store, no-transform");
    return result;
  }
};
