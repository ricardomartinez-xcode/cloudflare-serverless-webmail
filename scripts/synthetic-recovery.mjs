import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { join } from "node:path";
import { getPlatformProxy } from "wrangler";

// Test-only logical copy of one message. Never point this at a live configuration.
const digest = bytes => createHash("sha256").update(bytes).digest("hex");
const messageId = "synthetic-recovery";
const attachmentId = "synthetic-logo";

async function readSnapshot({ WEBMAIL_DB: db, MAIL_STORE: store }) {
  const message = await db.prepare("SELECT * FROM messages WHERE id=?").bind(messageId).first();
  const file = await db.prepare("SELECT * FROM attachments WHERE message_id=? AND id=?")
    .bind(messageId, attachmentId).first();
  assert.ok(message && file);
  const objects = [];
  for (const key of [message.source_key, message.body_key, file.object_key]) {
    const object = await store.get(key);
    assert.ok(object, "Missing synthetic object");
    const bytes = new Uint8Array(await object.arrayBuffer());
    objects.push({key, bytes, hash:digest(bytes), type:object.httpMetadata.contentType});
  }
  return {message, file, objects};
}

function validate(snapshot) {
  const {message, file, objects} = snapshot;
  assert.equal(message.id, messageId);
  assert.equal(file.message_id, message.id);
  assert.equal(message.attachment_count, 1);
  assert.deepEqual(objects.map(item => item.key), [message.source_key, message.body_key, file.object_key]);
  for (const object of objects) assert.equal(digest(object.bytes), object.hash, "Object hash mismatch");
  assert.equal(objects[2].bytes.length, file.byte_size);
}

async function restore({ WEBMAIL_DB: db, MAIL_STORE: store }, snapshot) {
  validate(snapshot);
  assert.equal(await db.prepare("SELECT count(*) AS n FROM messages").first("n"), 0);
  assert.equal((await store.list()).objects.length, 0);
  for (const item of snapshot.objects) {
    await store.put(item.key, item.bytes, {httpMetadata:{contentType:item.type}});
  }
  const statements = [];
  for (const [table, row] of [["messages", snapshot.message], ["attachments", snapshot.file]]) {
    // Column names originate from the destination schema, never the archive.
    const columns = (await db.prepare("PRAGMA table_info(" + table + ")").all()).results.map(c => c.name);
    const sql = "INSERT INTO " + table + " (" + columns.join(",") + ") VALUES (" + columns.map(() => "?").join(",") + ")";
    statements.push(db.prepare(sql).bind(...columns.map(name => row[name])));
  }
  await db.batch(statements);
  assert.deepEqual((await db.prepare("PRAGMA foreign_key_check").all()).results, []);
  assert.deepEqual(await readSnapshot({WEBMAIL_DB:db,MAIL_STORE:store}), snapshot);
}

export async function checkRecovery(sourceDir, destinationDir) {
  const open = dir => getPlatformProxy({
    configPath:"staging/wrangler.json", envFiles:[], remoteBindings:false, persist:{path:join(dir, "v3")}
  });
  const source = await open(sourceDir);
  let snapshot;
  try {
    const { WEBMAIL_DB: db, MAIL_STORE: store } = source.env;
    const logo = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=", "base64");
    const address = "test@mailbox.test";
    const raw = "Subject: Synthetic recovery\r\n\r\nSynthetic body";
    await db.prepare(`INSERT INTO messages
      (id,mailbox,mailbox_id,direction,sender,envelope_sender,body_key,source_key,received_at,attachment_count,delivery_status)
      VALUES(?,?,?,'inbound',?,?,'body','source',?,1,'received')`)
      .bind(messageId,address,"ae3c7a10-2de1-4aac-8a6e-7202130e6101",address,address,new Date().toISOString()).run();
    await db.prepare(`INSERT INTO attachments(id,message_id,filename,mime_type,byte_size,object_key,content_id,disposition)
      VALUES(?,?,'logo.png','image/png',?,'logo','<logo@test>','inline')`).bind(attachmentId,messageId,logo.length).run();
    await store.put("body", JSON.stringify({text:"Synthetic body"}), {httpMetadata:{contentType:"application/json"}});
    await store.put("source", raw, {httpMetadata:{contentType:"message/rfc822"}});
    await store.put("logo", logo, {httpMetadata:{contentType:"image/png"}});
    snapshot = await readSnapshot(source.env);
  } finally { await source.dispose(); }

  const destination = await open(destinationDir);
  try {
    const damaged = structuredClone(snapshot);
    damaged.objects[2].bytes[0] ^= 1;
    await assert.rejects(restore(destination.env, damaged), /Object hash mismatch/);
    await restore(destination.env, snapshot);
    console.log("Synthetic recovery OK: rejected corruption, restored 2 rows and 3 objects");
  } finally { await destination.dispose(); }
}
