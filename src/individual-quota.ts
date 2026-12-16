export const INDIVIDUAL_LIMIT = 20 * 1024 * 1024;

// Check before R2 writes, then enforce the same limit in the D1 transaction.
// raw_size tracks estimated message bytes, not the provider's physical R2 usage.
export async function individualOverQuota(env: Env, mailboxId: string, incoming: number): Promise<boolean> {
  const account = await env.WEBMAIL_DB.prepare(`SELECT
    (SELECT COALESCE(SUM(raw_size),0) FROM messages WHERE mailbox_id=t.mailbox_id) AS used
    FROM tenant_signups t WHERE t.mailbox_id=? AND t.verified_contact_hash LIKE 'native:%'`)
    .bind(mailboxId).first<{used:number}>();
  return !!account && account.used + incoming > INDIVIDUAL_LIMIT;
}

// Run after all copies are inserted, in the same D1 batch. The NOT NULL constraint
// aborts the whole batch on overflow. The anchor is always a new message in this batch.
export function enforceIndividualQuota(env:Env, anchor:string, mailboxIds:string[]):D1PreparedStatement {
  const ids = [...new Set(mailboxIds)];
  if (!ids.length || ids.length > 6) throw new Error("invalid_delivery_size");
  return env.WEBMAIL_DB.prepare(`UPDATE messages SET raw_size=NULL WHERE id=? AND EXISTS(
    SELECT 1 FROM tenant_signups t WHERE t.mailbox_id IN (${ids.map(()=>"?").join(",")})
      AND t.verified_contact_hash LIKE 'native:%'
      AND (SELECT SUM(m.raw_size) FROM messages m WHERE m.mailbox_id=t.mailbox_id)>?
  )`).bind(anchor,...ids,INDIVIDUAL_LIMIT);
}

export function quotaRejected(error:unknown):boolean {
  return error instanceof Error && error.message.includes("NOT NULL constraint failed: messages.raw_size");
}
