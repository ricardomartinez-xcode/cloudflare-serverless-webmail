type MultiDomainEnv = Env & { MAIL_DOMAINS?: string };

export function mailDomains(env: Env): string[] {
  const configured = String((env as MultiDomainEnv).MAIL_DOMAINS || env.MAIL_DOMAIN || "")
    .split(",")
    .map((value) => value.trim().toLowerCase())
    .filter(Boolean);
  return Array.from(new Set(configured));
}
