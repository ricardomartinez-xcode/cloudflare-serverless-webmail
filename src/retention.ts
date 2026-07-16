import { isUuid, positiveInteger } from "./utils";

interface ExpiredMessage {
  id: string;
  body_key: string;
  source_key: string | null;
}

interface PurgeMarker {
  id: string;
  keys: string[];
  createdAt: string;
  cutoff: string;
}

async function completePurge(
  env: Env,
  markerKey: string,
  marker: PurgeMarker
): Promise<boolean> {
  const result = await env.WEBMAIL_DB.prepare(
    `DELETE FROM messages
     WHERE id = ? AND is_deleted = 1 AND deleted_at IS NOT NULL AND deleted_at < ?`
  ).bind(marker.id, marker.cutoff).run();
  if (result.meta.changes !== 1) {
    const stillExists = await env.WEBMAIL_DB.prepare(
      "SELECT id FROM messages WHERE id = ?"
    ).bind(marker.id).first<{ id: string }>();
    if (stillExists) {
      // The message was restored or is no longer eligible. Never delete its objects.
      await env.MAIL_STORE.delete(markerKey);
      return false;
    }
  }

  await env.WEBMAIL_DB.prepare(
    "DELETE FROM attachments WHERE message_id = ?"
  ).bind(marker.id).run();
  if (marker.keys.length) await env.MAIL_STORE.delete(marker.keys);
  await env.MAIL_STORE.delete(markerKey);
  return true;
}

async function cleanupPendingPurges(env: Env): Promise<number> {
  const listed = await env.MAIL_STORE.list({ prefix: "maintenance/purge/", limit: 100 });
  let completed = 0;
  for (const entry of listed.objects) {
    try {
      const object = await env.MAIL_STORE.get(entry.key);
      if (!object) continue;
      const marker = JSON.parse(await object.text()) as Partial<PurgeMarker>;
      if (
        !isUuid(marker.id || "") ||
        !Array.isArray(marker.keys) ||
        marker.keys.some((key) => typeof key !== "string") ||
        typeof marker.cutoff !== "string" ||
        Number.isNaN(new Date(marker.cutoff).getTime())
      ) {
        console.error("purge_marker_invalid", { key: entry.key });
        continue;
      }
      if (await completePurge(env, entry.key, marker as PurgeMarker)) completed += 1;
    } catch (error) {
      console.error("pending_purge_cleanup_failed", { key: entry.key, error });
    }
  }
  return completed;
}

export async function cleanupExpiredTrash(env: Env): Promise<void> {
  const resumed = await cleanupPendingPurges(env);
  const retentionDays = positiveInteger(env.TRASH_RETENTION_DAYS, 30);
  const cutoff = new Date(Date.now() - retentionDays * 86_400_000).toISOString();
  const expired = await env.WEBMAIL_DB.prepare(
    `SELECT id, body_key, source_key
     FROM messages
     WHERE is_deleted = 1 AND deleted_at IS NOT NULL AND deleted_at < ?
     ORDER BY deleted_at ASC
     LIMIT 50`
  ).bind(cutoff).all<ExpiredMessage>();

  let deleted = 0;
  for (const message of expired.results ?? []) {
    try {
      const attachments = await env.WEBMAIL_DB.prepare(
        "SELECT object_key FROM attachments WHERE message_id = ?"
      ).bind(message.id).all<{ object_key: string }>();
      const marker: PurgeMarker = {
        id: message.id,
        keys: [
          message.body_key,
          ...(message.source_key ? [message.source_key] : []),
          ...(attachments.results ?? []).map((attachment) => attachment.object_key)
        ],
        createdAt: new Date().toISOString(),
        cutoff
      };
      const markerKey = `maintenance/purge/${message.id}.json`;
      await env.MAIL_STORE.put(markerKey, JSON.stringify(marker), {
        httpMetadata: { contentType: "application/json; charset=utf-8" }
      });

      if (await completePurge(env, markerKey, marker)) deleted += 1;
    } catch (error) {
      console.error("retention_cleanup_failed", { messageId: message.id, error });
    }
  }

  console.info("retention_cleanup_completed", { deleted, resumed, cutoff });
}
