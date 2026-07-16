export {};

declare global {
  interface Env {
    /** Secret: high-entropy key used for keyed, non-reversible security identifiers. */
    AUTH_ENCRYPTION_KEY?: string;
    /** Secret: required only when Turnstile login protection is enabled. */
    TURNSTILE_SECRET_KEY?: string;
    /** Secret: required only when explicit Email Routing rules are enabled. */
    CLOUDFLARE_EMAIL_ROUTING_TOKEN?: string;
  }
}
