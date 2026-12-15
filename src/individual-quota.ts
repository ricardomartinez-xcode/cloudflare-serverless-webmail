// Soft preflight before writing objects. Concurrent deliveries may overlap.
// raw_size tracks estimated message bytes, not the provider's physical R2 usage.
export async function individualOverQuota(env: Env, mailboxId: string, incoming: number): Promise<boolean> {
  const account = await env.WEBMAIL_DB.prepare(`SELECT
    (SELECT COALESCE(SUM(raw_size),0) FROM messages WHERE mailbox_id=t.mailbox_id) AS used
    FROM tenant_signups t WHERE t.mailbox_id=? AND t.verified_contact_hash LIKE 'native:%'`)
    .bind(mailboxId).first<{used:number}>();
  return !!account && account.used + incoming > 20 * 1024 * 1024;
}
