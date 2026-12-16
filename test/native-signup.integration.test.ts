import { env } from "cloudflare:workers";
import { createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { expect, it, vi, afterEach, beforeEach } from "vitest";
import { enforceIndividualQuota, INDIVIDUAL_LIMIT, quotaRejected } from "../src/individual-quota";
import worker from "../src/index";
import { resolveActiveRecipient } from "../src/authorization";

const origin="https://mail.relnets.com";
const domains=["relnets.com","relead.com.mx"];
const enabled={...env,NATIVE_SIGNUP_DOMAINS:domains.join(","),TURNSTILE_SITE_KEY:"test-public",TURNSTILE_SECRET_KEY:"synthetic-test-key"} as unknown as Env;
const password="synthetic test phrase 123";
async function call(path:string,init:RequestInit={},settings=enabled) {
  const ctx=createExecutionContext();
  const r=await worker.fetch(new Request(origin+path,init),settings,ctx);
  await waitOnExecutionContext(ctx);
  return r;
}
function post(path:string,data:object,settings=enabled,source=origin) {
  return call(path,{method:"POST",headers:{origin:source,"content-type":"application/json","cf-connecting-ip":"192.0.2.101"},body:JSON.stringify(data)},settings);
}
function signup(localPart:string,domain=domains[0],extra:object={}) {
  return post("/api/auth/signup",{localPart,domain,password,turnstileToken:crypto.randomUUID(),...extra});
}
function challenge(override:object={}) {
  return vi.spyOn(globalThis,"fetch").mockImplementation(async url=>{
    expect(String(url)).toBe("https://challenges.cloudflare.com/turnstile/v0/siteverify");
    return Response.json({success:true,action:"signup",hostname:"mail.relnets.com",...override});
  });
}
beforeEach(async()=>{
  await env.WEBMAIL_DB.prepare("DELETE FROM signup_rate_buckets WHERE bucket LIKE 'native:%'").run();
});
afterEach(()=>{vi.restoreAllMocks();});

it("requires exact origin, allowed domain, fixed user role and a signup challenge for Mail",async()=>{
  expect((await post("/api/auth/signup",{},enabled,"https://elsewhere.test")).status).toBe(403);
  expect((await post("/api/auth/signup",{domain:domains[0]},env)).status).toBe(403);
  expect((await signup("maria","other.test")).status).toBe(403);
  expect((await signup("maria",domains[0],{globalRole:"admin"})).status).toBe(400);
  expect((await signup("maria",domains[0],{password:"short"})).status).toBe(400);
  for(const name of ["ad.min","relnets-team","security00"]) expect((await signup(name)).status).toBe(409);
  for(const bad of [{success:false},{action:"login"},{hostname:"localhost"}]) {
    const spy=challenge(bad);
    expect((await signup("maria")).status).toBe(403);
    spy.mockRestore();
  }
  expect(await env.WEBMAIL_DB.prepare("SELECT count(*) n FROM users WHERE login='maria@relnets.com'").first("n")).toBe(0);
});

it("creates two private inboxes, limits daily signups, delivers internally and recovers without external email",async()=>{
  challenge();
  const token=crypto.randomUUID();
  const a=await signup("Luna",domains[0],{turnstileToken:token});
  expect(a.status).toBe(201);
  expect(a.headers.get("cache-control")).toContain("no-store");
  const {codes,address}=await a.json<{codes:string[],address:string}>();
  expect(address).toBe("luna@relnets.com");
  expect(new Set(codes).size).toBe(5);
  expect((await signup("other",domains[1],{turnstileToken:token})).status).toBe(429);
  expect((await signup("luna")).status).toBe(409);
  expect((await signup("luna",domains[1],{password:password+"B"})).status).toBe(201);
  expect((await signup("third")).status).toBe(429);
  expect(await resolveActiveRecipient(enabled,"third@relnets.com")).toBeNull();
  const owner=await resolveActiveRecipient(enabled,address);
  const peer=await resolveActiveRecipient(enabled,"luna@relead.com.mx");
  expect(owner!.id).not.toBe(peer!.id);
  expect((await post("/api/auth/login",{identifier:"luna",domain:domains[1],password})).status).toBe(401);
  const auth=await post("/api/auth/login",{identifier:"luna",domain:domains[0],password});
  expect(auth.status).toBe(200);
  const cookie=auth.headers.get("set-cookie")!.split(";")[0];
  const session=await call("/api/auth/session",{headers:{cookie}});
  await expect(session.json()).resolves.toMatchObject({user:{globalRole:"user",login:address},internalOnly:true,internalDomains:domains,mailboxes:[{id:owner!.id,role:"owner"}]});
  expect((await call("/api/messages?mailboxId="+peer!.id,{headers:{cookie}})).status).toBe(403);
  const csrf=(await auth.json<{csrfToken:string}>()).csrfToken;
  const send=(to:string)=>{
    const form=new FormData();
    for(const [key,value] of Object.entries({to,text:"test",subject:"synthetic",mailboxId:owner!.id,clientRequestId:crypto.randomUUID()})) form.set(key,value);
    return call("/api/messages/send",{method:"POST",headers:{cookie,origin,"x-csrf-token":csrf},body:form});
  };
  expect((await send("nobody@example.test")).status).toBe(403);
  await expect((await send(peer!.address)).json()).resolves.toMatchObject({transport:"internal",accepted:true});
  const page=await call("/api/messages?folder=sent&mailboxId="+owner!.id,{headers:{cookie}});
  const used=await env.WEBMAIL_DB.prepare("SELECT SUM(raw_size) n FROM messages WHERE mailbox_id=?").bind(owner!.id).first<number>("n");
  expect(used).toBeGreaterThan(0);
  expect(await page.json()).toMatchObject({mailboxId:owner!.id,storage:{usedBytes:used,limitBytes:INDIVIDUAL_LIMIT},counts:{sent:1}});
  await env.WEBMAIL_DB.prepare("UPDATE messages SET raw_size=20971520 WHERE mailbox_id=?").bind(peer!.id).run();
  expect((await send(peer!.address)).status).toBe(413);
  const reset=(domain:string)=>post("/api/auth/recovery-code",{identifier:"luna",domain,code:codes[0]});
  expect((await reset(domains[1])).status).toBe(401);
  expect((await reset(domains[0])).status).toBe(200);
  expect((await reset(domains[0])).status).toBe(401);
});

it("protects aliases and commits only one concurrent claim on an address",async()=>{
  challenge();
  const db=env.WEBMAIL_DB;
  await db.prepare("INSERT INTO mailbox_aliases(address,mailbox_id,created_at) SELECT 'taken@relnets.com',id,? FROM mailboxes LIMIT 1")
    .bind(new Date().toISOString()).run();
  expect((await signup("taken")).status).toBe(409);
  const results=await Promise.all([signup("individual"),signup("individual")]);
  expect(results.map(r=>r.status).sort()).toEqual([201,409]);
  expect(await db.prepare("SELECT COUNT(*) n FROM users WHERE login IN ('taken@relnets.com','individual@relnets.com')").first("n")).toBe(1);
});

it("rolls back concurrent deliveries above 20 MiB and accepts the exact boundary",async()=>{
  challenge();
  expect((await signup("quotabox",domains[0],{password:crypto.randomUUID().slice(0,6)})).status).toBe(201);
  const mailbox=(await resolveActiveRecipient(enabled,"quotabox@relnets.com"))!;
  const db=env.WEBMAIL_DB;
  const deliver=(bytes:number)=>{
    const id=crypto.randomUUID();
    return db.batch([
      db.prepare(`INSERT INTO messages(id,mailbox_id,mailbox,direction,sender,envelope_sender,body_key,received_at,raw_size,delivery_status)
        VALUES (?,?,?,'inbound','','','quota-test',?,?,'received')`)
        .bind(id,mailbox.id,mailbox.address,new Date().toISOString(),bytes),
      enforceIndividualQuota(enabled,id,[mailbox.id])
    ]);
  };
  const mib=1024*1024;
  const deliveries=await Promise.allSettled([deliver(11*mib),deliver(11*mib)]);
  expect(deliveries.filter(r=>r.status==="fulfilled")).toHaveLength(1);
  expect(deliveries.some(r=>r.status==="rejected" && quotaRejected(r.reason))).toBe(true);
  await deliver(9*mib);
  await expect(deliver(1)).rejects.toThrow(/messages.raw_size/);
  expect(await db.prepare("SELECT count(*) n, SUM(raw_size) bytes FROM messages WHERE mailbox_id=?")
    .bind(mailbox.id).first()).toEqual({n:2,bytes:INDIVIDUAL_LIMIT});
});
