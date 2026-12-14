import { describe, expect, it } from "vitest";
import { verifyAttachmentScan } from "../src/mail-engine";

const env = {MAIL_ENGINE_SCAN_ENABLED:"true",MAIL_ENGINE_TOKEN:"synthetic-local",
  MAIL_ENGINE_ACCESS_CLIENT_ID:"synthetic-id",MAIL_ENGINE_ACCESS_CLIENT_SECRET:"synthetic-access"} as Env;
const bytes = new TextEncoder().encode("synthetic fixture").buffer;
async function digest() {
  return Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",bytes)),b=>b.toString(16).padStart(2,"0")).join("");
}
const reply=(value:unknown,status=200)=>new Response(JSON.stringify(value),{status,headers:{"Content-Type":"application/json"}});
describe("private scanner gate",()=>{
  it("is disabled by default; missing config or oversized input fail closed",async()=>{
    const never=(async()=>{throw new Error("unexpected fetch");}) as typeof fetch;
    expect(await verifyAttachmentScan({} as Env,bytes,never)).toBeNull();
    expect((await verifyAttachmentScan({MAIL_ENGINE_SCAN_ENABLED:"true"} as Env,bytes,never))?.status).toBe(503);
    expect((await verifyAttachmentScan(env,new ArrayBuffer(4*1024*1024+1),never))?.status).toBe(503);
  });
  it("accepts only a clean verdict bound to exact bytes and fixed private endpoint",async()=>{
    const sha=await digest();
    const fetcher=(async(url,init)=>{
      expect(url).toBe("https://mail-engine.relnets.com/v1/scan");
      expect(init?.redirect).toBe("manual");
      expect(init?.body).toBe(bytes);
      expect(new Request(url,init).redirect).toBe("manual");
      return reply({verdict:"clean",sha256:sha});
    }) as typeof fetch;
    expect(await verifyAttachmentScan(env,bytes,fetcher)).toBeNull();
    for(const v of [{verdict:"clean",sha256:"other"},{verdict:"unavailable",sha256:sha},{}]) {
      expect((await verifyAttachmentScan(env,bytes,(async()=>reply(v)) as typeof fetch))?.status).toBe(503);
    }
    expect((await verifyAttachmentScan(env,bytes,(async()=>reply({verdict:"infected",sha256:sha})) as typeof fetch))?.status).toBe(415);
  });
  it("does not follow redirects or release bytes when the origin redirects",async()=>{
    let requests=0;
    const mock=(async(url,init)=>{
      requests++;
      expect(new Request(url,init).redirect).toBe("manual");
      return new Response(null,{status:302,headers:{Location:"https://untrusted.example.test/"}});
    }) as typeof fetch;
    expect((await verifyAttachmentScan(env,bytes,mock))?.status).toBe(503);
    const health=await probeMailEngine(env,mock);
    expect(health).toEqual({ok:false,health_status:302,clean_status:0,infected_status:0});
    expect(requests).toBe(2);
  });
  it("retains attachments after transport error or untrusted response",async()=>{
    for(const response of [reply({verdict:"clean"},503),new Response("bad"),reply({x:"x".repeat(4096)})]) {
      expect((await verifyAttachmentScan(env,bytes,(async()=>response) as typeof fetch))?.status).toBe(503);
    }
    expect((await verifyAttachmentScan(env,bytes,(async()=>{throw Error("offline");}) as typeof fetch))?.status).toBe(503);
  });
});

import { env as runtime } from "cloudflare:workers";
import { attachmentDigest, probeMailEngine, runEngineProbe } from "../src/mail-engine";
import { checkQuarantinedAttachment } from "../src/mail-quarantine";

const syntheticEnv = new Proxy(runtime as Env,{get(target,property,receiver) {
  if (property in env) return Reflect.get(env,property);
  return Reflect.get(target,property,receiver);
}});

describe("persistent engine diagnostics and quarantine",()=>{
  async function mockOrigin(url:RequestInfo|URL,init?:RequestInit) {
    if (String(url).endsWith("/health")) {
      const req=new Request(url,init);
      expect(req.method).toBe("POST");
      expect(req.redirect).toBe("manual");
      expect(await req.text()).toBe("{}");
      return reply({ok:true,scannerConfigured:true});
    }
    const bytes=init?.body as ArrayBuffer;
    const content=new TextDecoder().decode(bytes);
    if (content.includes("EICAR-STANDARD")) expect(bytes.byteLength).toBe(68);
    return reply({sha256:await attachmentDigest(bytes),verdict:content.includes("EICAR-STANDARD")?"infected":"clean"});
  }
  it("uses only fixed synthetic fixtures and persists a throttled probe",async()=>{
    const r=await probeMailEngine(syntheticEnv,mockOrigin as typeof fetch);
    expect(r).toEqual({ok:true,health_status:200,clean_status:200,infected_status:200});
    const result=await runEngineProbe(syntheticEnv,600,mockOrigin as typeof fetch);
    expect(result.attempted).toBe(true);
    expect(result.result?.status).toBe("ok");
    expect((await runEngineProbe(syntheticEnv,600,async()=>{throw Error("must not fetch");})).attempted).toBe(false);
  });
  it("persists pending on outage, resumes, then rejects a changed digest with an infected verdict",async()=>{
    const id=crypto.randomUUID(),mid=crypto.randomUUID(),key="synthetic/"+id;
    const stamp=new Date().toISOString();
    await runtime.WEBMAIL_DB.prepare("INSERT INTO messages(id,mailbox,direction,sender,envelope_sender,body_key,received_at,delivery_status) VALUES(?,'test@example.test','inbound','fixture@example.test','fixture@example.test','body',?,'received')").bind(mid,stamp).run();
    await runtime.WEBMAIL_DB.prepare("INSERT INTO attachments(id,message_id,filename,mime_type,byte_size,object_key) VALUES(?,?,'fixture.txt','text/plain',?,?)").bind(id,mid,bytes.byteLength,key).run();
    try{
      expect((await checkQuarantinedAttachment(syntheticEnv,id,bytes,async()=>{throw Error("offline");}))?.status).toBe(503);
      const state=()=>runtime.WEBMAIL_DB.prepare("SELECT state,digest FROM mail_engine_scans WHERE attachment_id=?").bind(id).first<{state:string;digest:string}>();
      expect((await state())?.state).toBe("pending");
      await runtime.WEBMAIL_DB.prepare("UPDATE mail_engine_scans SET retry_at=0 WHERE attachment_id=?").bind(id).run();
      expect(await checkQuarantinedAttachment(syntheticEnv,id,bytes,mockOrigin as typeof fetch)).toBeNull();
      expect((await state())?.state).toBe("clean");
      const different=new TextEncoder().encode("EICAR-STANDARD synthetic marker").buffer;
      const infected=(async()=>reply({sha256:await attachmentDigest(different),verdict:"infected"})) as typeof fetch;
      expect((await checkQuarantinedAttachment(syntheticEnv,id,different,infected))?.status).toBe(415);
      expect((await state())?.state).toBe("infected");
      expect((await checkQuarantinedAttachment(syntheticEnv,id,different,async()=>{throw Error("must not fetch");}))?.status).toBe(415);
    } finally { await runtime.WEBMAIL_DB.prepare("DELETE FROM messages WHERE id=?").bind(mid).run(); }
  });
});
