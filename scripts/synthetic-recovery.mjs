import { verifyMailConnect } from "./test-mail-connect.mjs";
import { testProtection } from "./test-protection.mjs";
import assert from "node:assert/strict";
import { createHash, pbkdf2Sync, randomBytes, randomUUID } from "node:crypto";
import { join } from "node:path";
import { getPlatformProxy } from "wrangler";

// Test-only logical copy of one message. Never point this at a live configuration.
const digest = bytes => createHash("sha256").update(bytes).digest("hex");
const messageId = randomUUID();
const attachmentId = randomUUID();
const mailboxId = randomUUID();
const address = "recovered@mailbox.test";

// The source and destination have independently provisioned test mailboxes.
// Credentials and sessions are never copied from the snapshot.
async function provision(db, id, email) {
  const login = email.split("@")[0];
  const now = new Date().toISOString();
  await db.batch([
    db.prepare(`INSERT INTO mailboxes(id,local_part,address,status,created_at,updated_at)
      VALUES(?,?,?,'active',?,?)`).bind(id,login,email,now,now),
    db.prepare(`INSERT INTO mailbox_provisioning(id,mailbox_id,mode,status,created_at,updated_at)
      VALUES(?,?,'catch_all','active',?,?)`).bind(randomUUID(),id,now,now)
  ]);
}

async function newOwner(db, id, email) {
  const user = randomUUID();
  const identifier = email.split("@")[0];
  const password = randomBytes(32).toString("base64url");
  const salt = randomBytes(16);
  const hash = pbkdf2Sync(password, salt, 100000, 32, "sha256");
  const now = new Date().toISOString();
  await db.batch([
    db.prepare(`INSERT INTO users(id,login,email,password_salt,password_hash,password_iterations,
      status,must_change_password,created_at,updated_at) VALUES(?,?,?,?,?,100000,'active',0,?,?)`)
      .bind(user,identifier,email,salt.toString("base64url"),hash.toString("base64url"),now,now),
    db.prepare(`INSERT INTO mailbox_members(mailbox_id,user_id,role,created_at,updated_at)
      VALUES(?,?,'owner',?,?)`).bind(id,user,now,now)
  ]);
  return {identifier, password};
}

function fingerprint({message, file, objects}) {
  return digest(JSON.stringify([message, file, objects.map(({key,hash,type}) => [key,hash,type])]));
}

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
  assert.equal(message.mailbox_id, mailboxId, "Unexpected mailbox");
  assert.equal(message.mailbox, address);
  assert.equal(file.id, attachmentId);
  assert.equal(file.message_id, message.id);
  assert.equal(message.attachment_count, 1);
  assert.equal(new Set(objects.map(item => item.key)).size, 3, "Invalid object set");
  assert.deepEqual(objects.map(item => item.key), [message.source_key, message.body_key, file.object_key]);
  for (const object of objects) assert.equal(digest(object.bytes), object.hash, "Object hash mismatch");
  assert.equal(objects[2].bytes.length, file.byte_size);
}

async function restore({ WEBMAIL_DB: db, MAIL_STORE: store }, snapshot, expected) {
  validate(snapshot);
  assert.equal(fingerprint(snapshot), expected, "Manifest mismatch");
  assert.equal(await db.prepare("SELECT address FROM mailboxes WHERE id=? AND status='active'")
    .bind(mailboxId).first("address"), address, "Mailbox mapping missing");
  assert.equal(await db.prepare("SELECT count(*) AS n FROM messages").first("n"), 0, "Destination contains messages");
  assert.equal((await store.list()).objects.length, 0, "Destination contains objects");
  for (const item of snapshot.objects) {
    await store.put(item.key, item.bytes, {httpMetadata:{contentType:item.type}});
  }
  // Do not publish D1 references until every staged object has been read back.
  for (const item of snapshot.objects) {
    const saved = await store.get(item.key);
    assert.ok(saved, "Missing staged object");
    assert.equal(saved.httpMetadata.contentType, item.type);
    assert.equal(digest(new Uint8Array(await saved.arrayBuffer())), item.hash, "Staged object mismatch");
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
  assert.equal(await db.prepare("PRAGMA quick_check").first("quick_check"), "ok");
  assert.deepEqual(await readSnapshot({WEBMAIL_DB:db,MAIL_STORE:store}), snapshot);
}

async function checkInterruptedCopy(db, snapshot, expected) {
  // Inject partial writes without touching a live bucket or deleting any objects.
  for (const failure of ["interruption", "corruption"]) {
    const staged = new Map();
    const store = {
      list: async () => ({objects:[...staged.keys()]}),
      put: async (key, bytes, options) => {
        if (failure === "interruption" && staged.size === 1) throw new Error("Interrupted copy");
        const copy = Uint8Array.from(bytes);
        if (failure === "corruption") copy[0] ^= 1;
        staged.set(key, {...options, arrayBuffer:async () => copy.buffer});
      },
      get: async key => staged.get(key)
    };
    const run = () => restore({WEBMAIL_DB:db, MAIL_STORE:store}, snapshot, expected);
    await assert.rejects(run(), failure === "interruption" ? /Interrupted copy/ : /Staged object mismatch/);
    await assert.rejects(run(), /Destination contains objects/);
    for (const table of ["messages", "attachments"]) {
      assert.equal(await db.prepare("SELECT count(*) AS n FROM " + table).first("n"), 0);
    }
  }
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
    await provision(db, mailboxId, address);
    const raw = "Subject: Synthetic recovery\r\n\r\nSynthetic body";
    await db.prepare(`INSERT INTO messages
      (id,mailbox,mailbox_id,direction,sender,envelope_sender,body_key,source_key,received_at,attachment_count,delivery_status)
      VALUES(?,?,?,'inbound',?,?,'body','source',?,1,'received')`)
      .bind(messageId,address,mailboxId,address,address,new Date().toISOString()).run();
    await db.prepare(`INSERT INTO attachments(id,message_id,filename,mime_type,byte_size,object_key,content_id,disposition)
      VALUES(?,?,'logo.png','image/png',?,'logo','<logo@test>','inline')`).bind(attachmentId,messageId,logo.length).run();
    await store.put("body", JSON.stringify({text:"Synthetic body"}), {httpMetadata:{contentType:"application/json"}});
    await store.put("source", raw, {httpMetadata:{contentType:"message/rfc822"}});
    await store.put("logo", logo, {httpMetadata:{contentType:"image/png"}});
    snapshot = await readSnapshot(source.env);
  } finally { await source.dispose(); }

  const destination = await open(destinationDir);
  try {
    const expected = fingerprint(snapshot);
    const db = destination.env.WEBMAIL_DB;
    const attempt = copy => restore(destination.env, copy, expected);
    await assert.rejects(attempt(snapshot), /Mailbox mapping missing/);
    await provision(db, mailboxId, address);
    const otherId = randomUUID();
    const otherAddress = "separate@mailbox.test";
    await provision(db, otherId, otherAddress);
    for (const [alter, reason] of [
      [copy => { copy.objects[2].bytes[0] ^= 1; }, /Object hash mismatch/],
      [copy => copy.objects.pop(), /Invalid object set/],
      [copy => { copy.message.mailbox_id = otherId; }, /Unexpected mailbox/],
      [copy => { copy.message.subject = "changed"; }, /Manifest mismatch/],
      [copy => { copy.objects[0].type = "text/plain"; }, /Manifest mismatch/],
      [copy => { copy.objects[2].bytes[0] ^= 1; copy.objects[2].hash = digest(copy.objects[2].bytes); }, /Manifest mismatch/]
    ]) {
      const damaged = structuredClone(snapshot);
      alter(damaged);
      await assert.rejects(attempt(damaged), reason);
    }
    await checkInterruptedCopy(db, snapshot, expected);
    await attempt(snapshot);
    await assert.rejects(attempt(snapshot), /Destination contains messages/);
    console.log("Synthetic recovery OK: rejected invalid snapshots, restored 2 rows and 3 objects");
    const owner = await newOwner(db, mailboxId, address);
    const other = await newOwner(db, otherId, otherAddress);
    await db.prepare(`INSERT INTO tenant_signups(user_id,mailbox_id,tenant_domain,verified_contact_hash,created_at)
      SELECT id,?,'mailbox.test','native:'||id,? FROM users WHERE email=?`)
      .bind(otherId,new Date().toISOString(),otherAddress).run();
    return async (origin,browser) => {
      const previousSession = await verifyRestoredMail(origin, owner, other, snapshot.objects[2].hash);
      await verifyMailConnect(browser, origin, other);
      await testProtection(browser, origin, owner, previousSession);
    };
  } finally { await destination.dispose(); }
}

async function verifyRestoredMail(origin, owner, other, imageHash) {
  assert.match(origin, /^http:\/\/127\.0\.0\.1:\d+$/);
  async function login(credentials) {
    const response = await fetch(origin + "/api/auth/login", {
      method:"POST", redirect:"error", headers:{origin, "content-type":"application/json"},
      body:JSON.stringify(credentials)
    });
    assert.equal(response.status, 200, "Local login");
    const cookie = response.headers.get("set-cookie")?.split(";")[0];
    assert.ok(cookie);
    const {csrfToken} = await response.json();
    return async (path, status = 200, form = null) => {
      const init = form ? {method:"POST",body:form,headers:{cookie,origin,"x-csrf-token":csrfToken}} : {headers:{cookie}};
      const result = await fetch(origin + path, {...init, redirect:"error"});
      assert.equal(result.status, status, path);
      assert.match(result.headers.get("cache-control") || "", /no-store/);
      return result;
    };
  }
  const allowed = await login(owner);
  const separate = await login(other);
  const list = "/api/messages?mailboxId=" + mailboxId;
  const search = list + "&q=recovered";
  const message = "/api/messages/" + messageId;
  const download = "/api/attachments/" + attachmentId;
  const inline = message + "/inline/" + attachmentId;
  const inbox = await (await allowed(list)).json();
  assert.deepEqual(inbox.messages.map(row => row.id), [messageId]);
  assert.equal((await (await allowed(search)).json()).totalCount, 1);
  const detail = await (await allowed(message)).json();
  assert.equal(detail.text, "Synthetic body");
  assert.equal(detail.attachments[0].id, attachmentId);
  for (const path of [download, inline]) {
    const response = await allowed(path);
    assert.equal(digest(new Uint8Array(await response.arrayBuffer())), imageHash);
    if (path === inline) assert.equal(response.headers.get("x-raster-type"), "image/png");
  }
  assert.equal((await (await separate("/api/messages")).json()).totalCount, 0);
  for (const path of [list, search, message, download, inline]) {
    await (await separate(path, 403)).arrayBuffer();
  }
  console.log("Restored Worker OK: two native logins, inbox, body, attachment, CID and mailbox isolation");
  async function deliver(sender, recipient, fromId, to, subject) {
    const form = new FormData();
    for (const [key,value] of Object.entries({mailboxId:fromId,to,subject,text:"Local test",clientRequestId:randomUUID()})) {
      form.set(key,value);
    }
    const result = await (await sender("/api/messages/send",201,form)).json();
    assert.equal(result.transport,"internal");
    const incoming = await (await recipient("/api/messages?folder=inbox")).json();
    const copies = incoming.messages.filter(row=>row.subject===subject);
    assert.equal(copies.length,1);
    const path = "/api/messages/"+copies[0].id;
    assert.equal((await (await recipient(path)).json()).text,"Local test");
    await sender(path,403);
    return incoming;
  }
  const peer = await deliver(allowed,separate,mailboxId,"separate@mailbox.test","Synthetic greeting");
  assert.equal(peer.storage.limitBytes,20*1024*1024);
  assert.ok(peer.storage.usedBytes>0);
  const reply = await deliver(separate,allowed,peer.mailboxId,address,"Synthetic reply");
  assert.equal(reply.storage.limitBytes,null);
  console.log("Internal round trip OK, managed and individual inboxes isolated");
  return allowed;
}
