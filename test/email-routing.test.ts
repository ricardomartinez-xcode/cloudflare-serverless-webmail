import { describe, expect, it, vi } from "vitest";
import { CloudflareEmailRoutingClient, EmailRoutingError } from "../src/email-routing";

const zoneId = "a".repeat(32);
const token = "test-routing-token-that-is-never-logged";
const env = {
  CLOUDFLARE_ZONE_ID: zoneId,
  CLOUDFLARE_EMAIL_ROUTING_TOKEN: token,
  EMAIL_ROUTING_WORKER_NAME: "cloudflare-serverless-webmail"
} as unknown as Env;

function api(result: unknown, resultInfo?: unknown, status = 200): Response {
  return Response.json({ success: status < 400, result, result_info: resultInfo, errors: status >= 400 ? [{ code: 9109 }] : [] }, { status });
}

describe("Cloudflare Email Routing client", () => {
  it("uses the official literal matcher and worker action payload", async () => {
    const fetcher = vi.fn()
      .mockResolvedValueOnce(api([], { total_pages: 1 }))
      .mockResolvedValueOnce(api({
        id: "b".repeat(32), enabled: true, source: "api",
        actions: [{ type: "worker", value: ["cloudflare-serverless-webmail"] }],
        matchers: [{ type: "literal", field: "to", value: "ventas@relead.com.mx" }]
      }));
    const rule = await new CloudflareEmailRoutingClient(env, fetcher).ensureRule("ventas@relead.com.mx");
    expect(rule.id).toBe("b".repeat(32));
    const [url, init] = fetcher.mock.calls[1];
    expect(url).toBe(`https://api.cloudflare.com/client/v4/zones/${zoneId}/email/routing/rules`);
    expect(init.method).toBe("POST");
    expect(JSON.parse(init.body)).toMatchObject({
      actions: [{ type: "worker", value: ["cloudflare-serverless-webmail"] }],
      matchers: [{ type: "literal", field: "to", value: "ventas@relead.com.mx" }],
      enabled: true,
      source: "api"
    });
    expect(init.redirect).toBe("error");
  });

  it("reuses an existing compatible rule without creating a duplicate", async () => {
    const existing = {
      id: "c".repeat(32), enabled: true, source: "api",
      actions: [{ type: "worker", value: ["cloudflare-serverless-webmail"] }],
      matchers: [{ type: "literal", field: "to", value: "ventas@relead.com.mx" }]
    };
    const fetcher = vi.fn().mockResolvedValue(api([existing], { total_pages: 1 }));
    await expect(new CloudflareEmailRoutingClient(env, fetcher).ensureRule("VENTAS@relead.com.mx"))
      .resolves.toMatchObject({ id: existing.id });
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it("sends a complete PUT document when disabling a rule", async () => {
    const existing = {
      id: "d".repeat(32), name: "Webmail: ventas@relead.com.mx", enabled: true,
      priority: 0, source: "api",
      actions: [{ type: "worker", value: ["cloudflare-serverless-webmail"] }],
      matchers: [{ type: "literal", field: "to", value: "ventas@relead.com.mx" }]
    };
    const fetcher = vi.fn()
      .mockResolvedValueOnce(api([existing], { total_pages: 1 }))
      .mockResolvedValueOnce(api({ ...existing, enabled: false }));
    await new CloudflareEmailRoutingClient(env, fetcher).disableRule(existing.id, "ventas@relead.com.mx");
    const [, init] = fetcher.mock.calls[1];
    expect(init.method).toBe("PUT");
    expect(JSON.parse(init.body)).toMatchObject({
      enabled: false,
      actions: existing.actions,
      matchers: existing.matchers
    });
  });

  it("does not leak the API token through sanitized failures", async () => {
    const fetcher = vi.fn().mockResolvedValue(Response.json({
      success: false,
      errors: [{ code: 9109, message: `denied ${token}` }]
    }, { status: 403 }));
    let failure: unknown;
    try {
      await new CloudflareEmailRoutingClient(env, fetcher).listRules();
    } catch (error) {
      failure = error;
    }
    expect(failure).toBeInstanceOf(EmailRoutingError);
    expect((failure as EmailRoutingError).safeMessage()).not.toContain(token);
    expect((failure as EmailRoutingError).safeMessage()).toContain("HTTP 403");
  });
});
