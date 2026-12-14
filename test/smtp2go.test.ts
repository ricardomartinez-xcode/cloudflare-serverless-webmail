import { describe, expect, it, vi } from "vitest";
import { env } from "cloudflare:workers";
import { smtp2goEnabled, sendSmtp2go, reserveSmtp2go, type Smtp2goMessage } from "../src/smtp2go";

const configured = {
  SMTP2GO_ENABLED: "true",
  SMTP2GO_SENDER_DOMAINS: "relnets.com,relead.com.mx",
  SMTP2GO_API_KEY: "synthetic-test-only"
} as Env;
const message: Smtp2goMessage = {
  from: "alice@relnets.com", to: ["a@example.test"], cc: ["b@example.test"], bcc: ["c@example.test"],
  replyTo: "alice@relnets.com", subject: "Test", text: "Synthetic",
  attachments: [{filename: "test.txt", mimeType: "text/plain", content: new Uint8Array([65,66,67]).buffer}]
};

describe("SMTP2GO transport, no live requests", () => {
  it("defaults off and fails closed when secret or domain is not authorized", () => {
    expect(smtp2goEnabled({} as Env, message.from)).toBe(false);
    expect(smtp2goEnabled(configured, message.from)).toBe(true);
    expect(smtp2goEnabled(configured, "alice@relead.com.mx")).toBe(true);
    expect(() => smtp2goEnabled(configured, "alice@external.test")).toThrow();
    expect(() => smtp2goEnabled({...configured, SMTP2GO_API_KEY: undefined}, message.from)).toThrow();
  });
  it("preserves recipient classes and attachments and authenticates only to the fixed HTTPS endpoint", async () => {
    const mock = vi.fn().mockResolvedValue(Response.json({data: {succeeded: 3, failed: 0, email_id: "test-id"}}));
    await expect(sendSmtp2go(configured, message, mock as typeof fetch)).resolves.toEqual({messageId: "test-id"});
    const [url, init] = mock.mock.calls[0];
    expect(url).toBe("https://api.smtp2go.com/v3/email/send");
    expect(init.redirect).toBe("manual");
    expect(init.headers["X-Smtp2go-Api-Key"]).toBe("synthetic-test-only");
    expect(JSON.parse(init.body)).toMatchObject({
      sender: message.from, to: message.to, cc: message.cc, bcc: message.bcc,
      custom_headers: [{header:"Reply-To",value:message.replyTo}],
      attachments:[{filename:"test.txt",mimetype:"text/plain",fileblob:"QUJD"}]
    });
    expect(init.body).not.toContain("synthetic-test-only");
  });
  it("does not treat partial acceptance or invalid replies as full success and never retries", async () => {
    for (const response of [
      Response.json({data:{succeeded:2,failed:1,email_id:"partial"}}),
      Response.json({data:{succeeded:3,failed:0}}),
      Response.json({error:"synthetic"}, {status:429})
    ]) {
      const mock = vi.fn().mockResolvedValue(response);
      await expect(sendSmtp2go(configured,message,mock as typeof fetch)).rejects.toThrow("smtp2go_response_unconfirmed");
      expect(mock).toHaveBeenCalledTimes(1);
    }
  });
  it("enforces concurrent reservations with an atomic database guard", async () => {
    await env.WEBMAIL_DB.prepare("DELETE FROM smtp2go_attempts").run();
    const result = await Promise.allSettled([
      reserveSmtp2go(env,crypto.randomUUID(),100).run(),
      reserveSmtp2go(env,crypto.randomUUID(),100).run()
    ]);
    expect(result.filter(r=>r.status==="fulfilled")).toHaveLength(1);
    const count = await env.WEBMAIL_DB.prepare("SELECT SUM(recipient_count) AS n FROM smtp2go_attempts").first<{n:number}>();
    expect(count?.n).toBe(100);
    await env.WEBMAIL_DB.prepare("DELETE FROM smtp2go_attempts").run();
  });
  it("rejects a reservation over the rolling monthly budget even after daily limits reset", async () => {
    await env.WEBMAIL_DB.prepare("DELETE FROM smtp2go_attempts").run();
    try {
      for (let i=0;i<9;i++) {
        await env.WEBMAIL_DB.prepare(
          "INSERT INTO smtp2go_attempts VALUES (?, CAST(strftime('%s','now') AS INTEGER)-172800, 100)"
        ).bind(crypto.randomUUID()).run();
      }
      await expect(reserveSmtp2go(env,crypto.randomUUID(),1).run()).rejects.toThrow(/smtp2go_quota_guard/);
    } finally {
      await env.WEBMAIL_DB.prepare("DELETE FROM smtp2go_attempts").run();
    }
  });
  it("rolls back the entire D1 batch when a quota reservation would overflow", async () => {
    await env.WEBMAIL_DB.prepare("DELETE FROM smtp2go_attempts").run();
    try {
      await expect(env.WEBMAIL_DB.batch([
        reserveSmtp2go(env,crypto.randomUUID(),100),
        reserveSmtp2go(env,crypto.randomUUID(),100)
      ])).rejects.toThrow(/smtp2go_quota_guard/);
      const result = await env.WEBMAIL_DB.prepare("SELECT COUNT(*) AS n FROM smtp2go_attempts").first<{n:number}>();
      expect(result?.n).toBe(0);
    } finally {
      await env.WEBMAIL_DB.prepare("DELETE FROM smtp2go_attempts").run();
    }
  });

});

import { smtp2goCycle } from "../src/smtp2go";
describe("SMTP2GO live-quota response validation without sending",()=>{
  it("constructs real runtime requests and rejects redirects without following",async()=>{
    const mock=vi.fn(async(url,init)=>{
      expect(new Request(url,init).redirect).toBe("manual");
      return new Response(null,{status:307,headers:{Location:"https://untrusted.example.test/"}});
    });
    expect(await smtp2goCycle(configured,mock as typeof fetch)).toBeNull();
    expect(mock).toHaveBeenCalledTimes(1);
    await expect(sendSmtp2go(configured,message,mock as typeof fetch)).rejects.toThrow("smtp2go_response_unconfirmed");
    expect(mock).toHaveBeenCalledTimes(2);
  });
  it("accepts only the expected free-plan counter",async()=>{
    const mock=vi.fn().mockResolvedValue(Response.json({data:{cycle_max:1000,cycle_used:100,cycle_remaining:900}}));
    expect(await smtp2goCycle(configured,mock as typeof fetch)).toEqual({used:100,remaining:900,maximum:1000});
    expect(mock.mock.calls[0][0]).toBe("https://api.smtp2go.com/v3/stats/email_cycle");
    expect(mock.mock.calls[0][1].redirect).toBe("manual");
    for(const data of [{cycle_max:10000,cycle_used:0,cycle_remaining:10000},{cycle_max:1000,cycle_used:1,cycle_remaining:1000},{cycle_max:1000,cycle_used:-1,cycle_remaining:1001}]){
      expect(await smtp2goCycle(configured,async()=>Response.json({data}))).toBeNull();
    }
    expect(await smtp2goCycle(configured,async()=>new Response("x".repeat(5000)))).toBeNull();
  });
});
