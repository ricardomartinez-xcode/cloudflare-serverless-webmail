import { establishOidcSession, createSetupToken, writeAudit, requestIpHash } from "./auth";
import { provisionSignup, readSignup } from "./tenant-signup";
import { linkIdentity, linkNonce, linkStatus, unlinkIdentity } from "./oidc-link";
import type { Principal } from "./types";
import { HttpError, json } from "./utils";

/**
 * Server-side OpenID Connect authorization-code flow for Relnets Mail.
 * Local D1 roles and mailbox memberships remain the sole authority.
 * This is opt-in until the isolated Keycloak realm and client are provisioned.
 */
const RELNETS_ISSUER = "https://sso.relnets.com/realms/RelNets";
const OIDC_STATE_COOKIE = "__Host-relnets_oidc_state";
const CALLBACK_URL = "https://mail.relnets.com/api/auth/oidc/callback";
const STATE_TTL_SECONDS = 300;

type Claims = {
  iss?: string;
  aud?: string | string[];
  azp?: string;
  sub?: string;
  email?: string;
  email_verified?: boolean;
  nonce?: string;
  exp?: number;
  iat?: number;
  nbf?: number;
  auth_time?: number;
};

function base64url(data: Uint8Array): string {
  let binary = "";
  for (const byte of data) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function decodeBase64url(value: string): Uint8Array {
  if (!/^[A-Za-z0-9_-]+$/.test(value)) throw new HttpError(401, "Invalid identity token", "oidc_token_invalid");
  const input = value.replace(/-/g, "+").replace(/_/g, "/");
  const data = atob(input + "=".repeat((4 - input.length % 4) % 4));
  return Uint8Array.from(data, (part) => part.charCodeAt(0));
}

function randomSecret(): string {
  return base64url(crypto.getRandomValues(new Uint8Array(32)));
}

async function sha256(value: string): Promise<string> {
  const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return base64url(new Uint8Array(hash));
}

function config(env: Env): { issuer: string; clientId: string; secret: string } | null {
  if (String(env.OIDC_ENABLED) !== "true") return null;
  const issuer = String(env.OIDC_ISSUER || "").replace(/\/$/, "");
  const clientId = String(env.OIDC_CLIENT_ID || "");
  const secret = String(env.OIDC_CLIENT_SECRET || "");
  if (!issuer || !clientId || !secret) return null;
  const url = new URL(issuer);
  if (url.protocol !== "https:" || url.username || url.password || url.search || url.hash ||
    url.origin !== "https://sso.relnets.com" || (issuer !== RELNETS_ISSUER && issuer !== "https://sso.relnets.com/realms/relnets-mail")) {
    throw new HttpError(503, "OIDC issuer misconfigured", "oidc_issuer_invalid");
  }
  if (issuer === RELNETS_ISSUER && clientId !== "relnets-mail") {
    throw new HttpError(503, "Invalid RelNets client", "oidc_client_invalid");
  }
  return { issuer, clientId, secret };
}

export function oidcAvailable(env: Env): boolean {
  return Boolean(config(env));
}

function cookie(name: string, value: string, maxAge: number): string {
  return `${name}=${value}; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=${maxAge}`;
}

function findCookie(request: Request, name: string): string {
  const source = request.headers.get("Cookie") || "";
  const entry = source.split(";").map((part) => part.trim())
    .find((part) => part.startsWith(name + "="));
  return entry ? entry.slice(name.length + 1) : "";
}

function clearCookie(): string {
  return cookie(OIDC_STATE_COOKIE, "", 0);
}

async function begin(request: Request, env: Env, c: NonNullable<ReturnType<typeof config>>, signup: string | null = null, link?: Principal): Promise<Response> {
  const state = randomSecret();
  const verifier = randomSecret();
  const nonce = link ? await linkNonce(link,state) : randomSecret();
  const now = new Date();
  const expires = new Date(now.getTime() + STATE_TTL_SECONDS * 1000).toISOString();
  await env.WEBMAIL_DB.prepare(
    "INSERT INTO oidc_auth_requests (state_hash, verifier, nonce, expires_at, created_at, signup_address) VALUES (?, ?, ?, ?, ?, ?)"
  ).bind(await sha256(state), verifier, nonce, expires, now.toISOString(), signup).run();
  const authorize = new URL(c.issuer + "/protocol/openid-connect/auth");
  authorize.searchParams.set("client_id", c.clientId);
  authorize.searchParams.set("redirect_uri", CALLBACK_URL);
  authorize.searchParams.set("response_type", "code");
  authorize.searchParams.set("scope", "openid email profile");
  if (link) authorize.searchParams.set("max_age","0");
  if (signup || link) authorize.searchParams.set("prompt", "login");
  authorize.searchParams.set("state", state);
  authorize.searchParams.set("nonce", nonce);
  authorize.searchParams.set("code_challenge", await sha256(verifier));
  authorize.searchParams.set("code_challenge_method", "S256");
  const headers = new Headers({
    "Location": authorize.toString(),
    "Cache-Control": "no-store",
    "Referrer-Policy": "no-referrer",
    "Set-Cookie": cookie(OIDC_STATE_COOKIE, state, STATE_TTL_SECONDS)
  });
  if (link) {
    headers.delete("Location");
    return Response.json({authorize:authorize.toString()},{headers});
  }
  return new Response(null, { status: 302, headers });
}

async function verifyIdToken(idToken: string, c: NonNullable<ReturnType<typeof config>>, nonce: string): Promise<Claims> {
  const parts = idToken.split(".");
  if (parts.length !== 3) throw new HttpError(401, "Invalid identity token", "oidc_token_invalid");
  const header = JSON.parse(new TextDecoder().decode(decodeBase64url(parts[0]))) as { alg?: string; kid?: string; typ?: string };
  const claims = JSON.parse(new TextDecoder().decode(decodeBase64url(parts[1]))) as Claims;
  if (header.alg !== "RS256" || !header.kid || typeof claims.sub !== "string" || !/^[!-~]{1,255}$/.test(claims.sub) || !claims.nonce ||
    claims.iss !== c.issuer || claims.nonce !== nonce) {
    throw new HttpError(401, "Identity token rejected", "oidc_claims_invalid");
  }
  const audience = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
  if (!audience.includes(c.clientId) || ((audience.length > 1 || claims.azp !== undefined) && claims.azp !== c.clientId)) {
    throw new HttpError(401, "Identity token audience mismatch", "oidc_audience_invalid");
  }
  const seconds = Math.floor(Date.now() / 1000);
  if (typeof claims.exp !== "number" || claims.exp <= seconds ||
    typeof claims.iat !== "number" || claims.iat > seconds + 60 ||
    (typeof claims.nbf === "number" && claims.nbf > seconds + 60)) {
    throw new HttpError(401, "Identity token expired", "oidc_token_expired");
  }
  if (claims.email_verified !== true || typeof claims.email !== "string") {
    throw new HttpError(403, "Verified email required", "oidc_email_unverified");
  }
  const response = await fetch(c.issuer + "/protocol/openid-connect/certs", { redirect: "manual" });
  if (!response.ok) throw new HttpError(503, "Identity provider unavailable", "oidc_provider_unavailable");
  const keySet = await response.json<{ keys: (JsonWebKey & { kid?: string; use?: string; alg?: string })[] }>();
  const signingKey = keySet.keys.find((key) => key.kid === header.kid &&
    key.kty === "RSA" && (!key.use || key.use === "sig") &&
    (!key.alg || key.alg === "RS256"));
  if (!signingKey) throw new HttpError(401, "Identity signing key missing", "oidc_signing_key_missing");
  const key = await crypto.subtle.importKey(
    "jwk", signingKey, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["verify"]
  );
  const signed = new TextEncoder().encode(parts[0] + "." + parts[1]);
  const signature = new Uint8Array(decodeBase64url(parts[2]));
  if (!await crypto.subtle.verify("RSASSA-PKCS1-v1_5", key, signature.buffer, signed)) {
    throw new HttpError(401, "Invalid identity signature", "oidc_signature_invalid");
  }
  return claims;
}

async function resolveUser(env: Env, issuer: string, claims: Claims): Promise<string> {
  const subject = claims.sub!;
  const existing = await env.WEBMAIL_DB.prepare(
    `SELECT i.user_id, u.status FROM oidc_identities i
     JOIN users u ON u.id = i.user_id
     WHERE i.issuer = ? AND i.subject = ?`
  ).bind(issuer, subject).first<{ user_id: string; status: string }>();
  if (existing) {
    if (existing.status !== "active") throw new HttpError(403, "Account not active", "oidc_account_disabled");
    return existing.user_id;
  }
  // Never link an existing account by email alone. Legacy links require a separately authenticated admin/user workflow.
  throw new HttpError(403, "Account not linked", "oidc_account_not_linked");
}

async function callback(request: Request, env: Env, c: NonNullable<ReturnType<typeof config>>): Promise<Response> {
  const url = new URL(request.url);
  const state = url.searchParams.get("state") || "";
  const code = url.searchParams.get("code") || "";
  const cookieState = findCookie(request, OIDC_STATE_COOKIE);
  if (!state || state.length !== 43 || state !== cookieState || !code || code.length > 4096 ||
    url.searchParams.has("error")) {
    throw new HttpError(401, "SSO state mismatch", "oidc_state_invalid");
  }
  const stateHash = await sha256(state);
  const now = new Date().toISOString();
  const saved = await env.WEBMAIL_DB.prepare(
    "SELECT verifier, nonce, signup_address FROM oidc_auth_requests WHERE state_hash=? AND consumed_at IS NULL AND expires_at > ?"
  ).bind(stateHash, now).first<{ verifier: string; nonce: string; signup_address: string | null }>();
  if (!saved) throw new HttpError(401, "SSO request expired", "oidc_state_expired");
  const marked = await env.WEBMAIL_DB.prepare(
    "UPDATE oidc_auth_requests SET consumed_at=? WHERE state_hash=? AND consumed_at IS NULL AND expires_at > ?"
  ).bind(now, stateHash, now).run();
  if (marked.meta.changes !== 1) throw new HttpError(401, "SSO request already used", "oidc_state_consumed");

  const credentials = new URLSearchParams({
    grant_type: "authorization_code",
    code,
    redirect_uri: CALLBACK_URL,
    code_verifier: saved.verifier,
    client_id: c.clientId,
    client_secret: c.secret
  });
  const exchange = await fetch(c.issuer + "/protocol/openid-connect/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: credentials,
    redirect: "manual"
  });
  if (!exchange.ok) throw new HttpError(401, "SSO code rejected", "oidc_code_rejected");
  const token = await exchange.json<{ id_token?: string; token_type?: string }>();
  if (!token.id_token) throw new HttpError(401, "SSO ID token missing", "oidc_token_missing");
  const claims = await verifyIdToken(token.id_token, c, saved.nonce);
  let verifiedOwner: string | undefined;
  if (c.issuer === RELNETS_ISSUER) {
    if (saved.signup_address || !/^[^@\s]+@(?:relnets\.com|relead\.com\.mx)$/i.test(claims.email!)) {
      throw new HttpError(403,"RelNets address required","oidc_mailbox_required");
    }
    // The external recovery address and aliases cannot serve as a mailbox identity.
    const owner=await env.WEBMAIL_DB.prepare(`SELECT u.id FROM users u
      JOIN mailbox_members mm ON mm.user_id=u.id AND mm.role='owner'
      JOIN mailboxes m ON m.id=mm.mailbox_id AND m.status='active'
      WHERE u.email=? COLLATE NOCASE AND m.address=u.email COLLATE NOCASE
        AND u.status='active' AND u.global_role='user'`).bind(claims.email!).first<{id:string}>();
    if (!owner) throw new HttpError(403,"Active mailbox required","oidc_mailbox_required");
    verifiedOwner=owner.id;
  }
  if (saved.nonce.startsWith("link.")) {
    await linkIdentity(request,env,c.issuer,claims.sub!,claims.email!,saved.nonce,state,claims.auth_time);
    return new Response(null,{status:303,headers:{
      "Location":"/?sso_link=complete","Cache-Control":"no-store","Referrer-Policy":"no-referrer","Set-Cookie":clearCookie()
    }});
  }
  const userId = saved.signup_address
    ? await provisionSignup(env, c.issuer, claims.sub!, claims.email!, saved.signup_address)
    : await resolveUser(env, c.issuer, claims);
  if (saved.signup_address) {
    // New identities only: offer native credentials using the existing one-time setup flow.
    await writeAudit(env, userId, "auth.tenant_signup", "user", userId, { domain: saved.signup_address.split("@")[1] }, await requestIpHash(request, env));
    const setup = await createSetupToken(env, userId);
    const headers = new Headers({ "Location": "/#/setup?token=" + encodeURIComponent(setup.token), "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" });
    headers.append("Set-Cookie", clearCookie());
    return new Response(null, { status: 303, headers });
  }
  if (verifiedOwner && verifiedOwner !== userId) throw new HttpError(403,"Mailbox mismatch","oidc_mailbox_mismatch");
  const session = await establishOidcSession(request, env, userId, c.issuer, claims.sub!);
  const headers = new Headers({ "Location": "/", "Cache-Control": "no-store" });
  headers.append("Set-Cookie", session.cookie);
  headers.append("Set-Cookie", clearCookie());
  return new Response(null, { status: 303, headers });
}

export async function handleOidcRequest(request: Request, env: Env): Promise<Response | null> {
  const url = new URL(request.url);
  if (!["/api/auth/oidc/start","/api/auth/oidc/callback","/api/auth/oidc/signup"].includes(url.pathname)) return null;
  const signup = url.pathname.endsWith("/signup");
  if (url.origin !== "https://mail.relnets.com") return new Response("Origin not allowed", { status: 403 });
  if (request.method !== (signup ? "POST" : "GET")) return new Response("Method not allowed", { status: 405 });
  const c = config(env);
  if (!c || (signup && c.issuer === RELNETS_ISSUER)) return new Response("SSO operation unavailable", { status: 503 });
  try {
    return signup ? await begin(request, env, c, await readSignup(request, env)) : url.pathname.endsWith("/start") ? await begin(request, env, c) : await callback(request, env, c);
  } catch {
    // Do not disclose identity-provider errors or account existence in browser redirects.
    const headers = new Headers({ "Location": "/?auth_error=sso", "Cache-Control": "no-store" });
    headers.append("Set-Cookie", clearCookie());
    return new Response(null, { status: 303, headers });
  }
}

export async function accountOidc(request: Request, env: Env, principal: Principal): Promise<Response> {
  if (new URL(request.url).origin !== "https://mail.relnets.com") return json({error:"Origen no permitido."},403);
  const c = config(env);
  const status = await linkStatus(env,principal,!!c);
  if (request.method === "GET") return json(status);
  if (!status.fresh || !status.action) return json({error:"Se requiere un inicio reciente con contraseña."},403);
  if (request.method === "DELETE" && status.action === "unlink") {
    await unlinkIdentity(request,env,principal);
    return json({ok:true});
  }
  if (request.method === "POST" && c && status.action === "link") {
    return begin(request,env,c,null,principal);
  }
  return json({error:"Operación no permitida."},405);
}
