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
      expect(init?.redirect).toBe("error");
      expect(init?.body).toBe(bytes);
      return reply({verdict:"clean",sha256:sha});
    }) as typeof fetch;
    expect(await verifyAttachmentScan(env,bytes,fetcher)).toBeNull();
    for(const v of [{verdict:"clean",sha256:"other"},{verdict:"unavailable",sha256:sha},{}]) {
      expect((await verifyAttachmentScan(env,bytes,(async()=>reply(v)) as typeof fetch))?.status).toBe(503);
    }
    expect((await verifyAttachmentScan(env,bytes,(async()=>reply({verdict:"infected",sha256:sha})) as typeof fetch))?.status).toBe(415);
  });
  it("retains attachments after transport error or untrusted response",async()=>{
    for(const response of [reply({verdict:"clean"},503),new Response("bad"),reply({x:"x".repeat(4096)})]) {
      expect((await verifyAttachmentScan(env,bytes,(async()=>response) as typeof fetch))?.status).toBe(503);
    }
    expect((await verifyAttachmentScan(env,bytes,(async()=>{throw Error("offline");}) as typeof fetch))?.status).toBe(503);
  });
});
