export {};

declare global {
  interface Env {
    STAGE_PASSKEY_ORIGIN?: string;
    MAIL_SUMMARY_ENABLED?: string;
    AI?: {run(model:string, input:unknown):Promise<{response:unknown}>};
    INTERNAL_MAIL_ENABLED?: string;
    MAIL_ENGINE_SCAN_ENABLED?: string;
    MAIL_IMAGE_PROXY_ENABLED?: string;
    MAIL_IMAGE_PROXY_HOSTS?: string;
    MAIL_ENGINE_PROBE_ENABLED?: string;
    MAIL_ENGINE_TOKEN?: string;
    MAIL_ENGINE_ACCESS_CLIENT_ID?: string;
    MAIL_ENGINE_ACCESS_CLIENT_SECRET?: string;
    SMTP2GO_ENABLED?: string;
    SMTP2GO_SENDER_DOMAINS?: string;
    /** Worker secret. Never include in Git, logs or client responses. */
    SMTP2GO_API_KEY?: string;
    MAIL_SIGNUP_ENABLED?: string;
    MAIL_SIGNUP_DOMAINS?: string;
    /** Confidential OIDC client secret; never store in wrangler.jsonc. */
    OIDC_CLIENT_SECRET?: string;
    /** Secret: high-entropy key used for keyed, non-reversible security identifiers. */
    AUTH_ENCRYPTION_KEY?: string;
    /** Secret: required only when Turnstile login protection is enabled. */
    TURNSTILE_SECRET_KEY?: string;
    /** Secret: required only when explicit Email Routing rules are enabled. */
    CLOUDFLARE_EMAIL_ROUTING_TOKEN?: string;
  }
}
