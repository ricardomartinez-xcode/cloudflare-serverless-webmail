import { env } from "cloudflare:workers";
import { createExecutionContext } from "cloudflare:test";
import { describe, expect, it, vi } from "vitest";
import worker from "../src/index";
import { bytesToBase64Url } from "../src/security";
import { signupDomains, signupAddress, provisionSignup, readSignup, limitSignupSend } from "../src/tenant-signup";
const issuer="https://sso.relnets.com/realms/relnets-mail";
function enabled(): Env {
  return {...env, MAIL_SIGNUP_ENABLED:"true", MAIL_SIGNUP_DOMAINS:"relnets.com,relead.com.mx"} as Env;
}
describe("tenant signup",()=>{
  it("fails closed without enabled domains and rejects reserved names",()=>{
    expect(signupDomains(env)).toEqual([]);
    expect(signupDomains(enabled())).toEqual(["relnets.com","relead.com.mx"]);
    expect(()=>signupAddress(enabled(),"admin","relnets.com")).toThrow();
    expect(()=>signupAddress(enabled(),"person","example.com")).toThrow();
    expect(()=>signupAddress(enabled(),"person","RELEAD.COM.MX")).toThrow();
  });
  it("creates separate full-address identities and owner memberships for the same local part in different domains",async()=>{
    const e=enabled(), local="tenant-"+crypto.randomUUID().slice(0,8);
    const a=local+"@relnets.com", b=local+"@relead.com.mx";
    const uid1=await provisionSignup(e,issuer,crypto.randomUUID(),local+"-a@example.com",a);
    const uid2=await provisionSignup(e,issuer,crypto.randomUUID(),local+"-b@example.com",b);
    expect(uid1).not.toEqual(uid2);
    const rows=await e.WEBMAIL_DB.prepare("SELECT u.login,u.global_role,mm.role,m.address,t.tenant_domain FROM users u JOIN mailbox_members mm ON mm.user_id=u.id JOIN mailboxes m ON m.id=mm.mailbox_id JOIN tenant_signups t ON t.user_id=u.id WHERE u.id IN (?,?) ORDER BY m.address").bind(uid1,uid2).all();
    expect(rows.results).toEqual([
      {login:b,global_role:"user",role:"owner",address:b,tenant_domain:"relead.com.mx"},
      {login:a,global_role:"user",role:"owner",address:a,tenant_domain:"relnets.com"}
    ]);
  });
  it("rejects takeover, duplicate verified contact, existing aliases and managed verification emails atomically",async()=>{
    const e=enabled(), local="safe-"+crypto.randomUUID().slice(0,8), a=local+"@relnets.com", c=local+"@example.com", subject=crypto.randomUUID();
    const id=await provisionSignup(e,issuer,subject,c,a);
    await expect(provisionSignup(e,issuer,crypto.randomUUID(),"other-"+c,a)).rejects.toThrow();
    await expect(provisionSignup(e,issuer,crypto.randomUUID(),c,local+"@relead.com.mx")).rejects.toThrow();
    await expect(provisionSignup(e,issuer,crypto.randomUUID(),a,"other-"+a)).rejects.toThrow();
    const mailbox=await e.WEBMAIL_DB.prepare("SELECT mailbox_id FROM tenant_signups WHERE user_id=?").bind(id).first<{mailbox_id:string}>();
    const alias="alias-"+a;
    await e.WEBMAIL_DB.prepare("INSERT INTO mailbox_aliases(address,mailbox_id,created_at) VALUES(?,?,?)").bind(alias,mailbox!.mailbox_id,new Date().toISOString()).run();
    await expect(provisionSignup(e,issuer,crypto.randomUUID(),"alias-"+c,alias)).rejects.toThrow();
    expect(await e.WEBMAIL_DB.prepare("SELECT id FROM users WHERE login=?").bind(alias).first()).toBeNull();
    expect(await e.WEBMAIL_DB.prepare("SELECT id FROM users WHERE login=?").bind(local+"@relead.com.mx").first()).toBeNull();
    await expect(limitSignupSend(e,id,6)).rejects.toThrow();
    for(let i=0;i<4;i++) await limitSignupSend(e,id,5);
    await expect(limitSignupSend(e,id,1)).rejects.toThrow();
  });
  it("rejects cross-origin registration and rate limits signup starts",async()=>{
    const e=enabled(), ip="203.0.113.89";
    const req=(origin:string)=>new Request("https://mail.relnets.com/api/auth/oidc/signup",{method:"POST",headers:{origin,"content-type":"application/x-www-form-urlencoded","cf-connecting-ip":ip},body:"localPart=testuser&domain=relnets.com"});
    await expect(readSignup(req("https://example.com"),e)).rejects.toThrow();
    for(let i=0;i<5;i++) await expect(readSignup(req("https://mail.relnets.com"),e)).resolves.toBe("testuser@relnets.com");
    await expect(readSignup(req("https://mail.relnets.com"),e)).rejects.toThrow();
  });
  it("exposes disabled OIDC route without authenticating and does not advertise signup",async()=>{
    const res=await worker.fetch(new Request("https://mail.relnets.com/api/auth/oidc/start"),env,createExecutionContext());
    expect(res.status).toBe(503);
    const cfg=await worker.fetch(new Request("https://mail.relnets.com/api/auth/config"),env,createExecutionContext());
    expect(await cfg.json()).toMatchObject({signup:{domains:[]}});
  });
  it("completes a signed OIDC signup, sets a native password and denies callback replay",async()=>{
    const e={...enabled(),OIDC_ENABLED:"true",OIDC_CLIENT_SECRET:"test-only-oidc-secret"} as unknown as Env;
    const local="oidc-"+crypto.randomUUID().slice(0,8), address=local+"@relnets.com";
    const start=await worker.fetch(new Request("https://mail.relnets.com/api/auth/oidc/signup",{method:"POST",headers:{origin:"https://mail.relnets.com","content-type":"application/x-www-form-urlencoded","cf-connecting-ip":"203.0.113.90"},body:"localPart="+local+"&domain=relnets.com"}),e,createExecutionContext());
    expect(start.status).toBe(302);
    const authorize=new URL(start.headers.get("location")!);
    expect(authorize.searchParams.get("code_challenge_method")).toBe("S256");
    const state=authorize.searchParams.get("state")!, nonce=authorize.searchParams.get("nonce")!;
    const stateCookie=start.headers.get("set-cookie")!.split(";")[0];
    const pair=await crypto.subtle.generateKey({name:"RSASSA-PKCS1-v1_5",modulusLength:2048,publicExponent:new Uint8Array([1,0,1]),hash:"SHA-256"},true,["sign","verify"]) as CryptoKeyPair;
    const jwk=await crypto.subtle.exportKey("jwk",pair.publicKey);
    const encode=(v:unknown)=>bytesToBase64Url(new TextEncoder().encode(JSON.stringify(v)));
    const seconds=Math.floor(Date.now()/1000);
    const input=encode({alg:"RS256",kid:"test-key"})+"."+encode({iss:issuer,aud:e.OIDC_CLIENT_ID,sub:crypto.randomUUID(),email:local+"@example.com",email_verified:true,nonce,iat:seconds,exp:seconds+300});
    const sig=await crypto.subtle.sign("RSASSA-PKCS1-v1_5",pair.privateKey,new TextEncoder().encode(input));
    const token=input+"."+bytesToBase64Url(new Uint8Array(sig));
    const spy=vi.spyOn(globalThis,"fetch").mockImplementation(async (url,init)=>{
      if(String(url).endsWith("/token")){
        expect(new URLSearchParams(init?.body as URLSearchParams).get("code_verifier")).toBeTruthy();
        return Response.json({id_token:token});
      }
      if(String(url).endsWith("/certs")) return Response.json({keys:[{...jwk,kid:"test-key",use:"sig",alg:"RS256"}]});
      throw new Error("Unexpected fetch");
    });
    try {
      const callback=()=>worker.fetch(new Request("https://mail.relnets.com/api/auth/oidc/callback?state="+state+"&code=synthetic-code",{headers:{cookie:stateCookie}}),e,createExecutionContext());
      const done=await callback();
      expect(done.status).toBe(303);
      const fragment=done.headers.get("location")!;
      expect(fragment).toMatch(/^\/#\/setup\?token=/);
      const setupToken=fragment.split("token=")[1];
      const password="a secure synthetic password";
      const setup=await worker.fetch(new Request("https://mail.relnets.com/api/auth/setup",{method:"POST",headers:{origin:"https://mail.relnets.com","content-type":"application/json"},body:JSON.stringify({token:setupToken,password})}),e,createExecutionContext());
      expect(setup.status).toBe(200);
      const login=await worker.fetch(new Request("https://mail.relnets.com/api/auth/login",{method:"POST",headers:{origin:"https://mail.relnets.com","content-type":"application/json"},body:JSON.stringify({identifier:address,password})}),e,createExecutionContext());
      expect(login.status).toBe(200);
      expect((await callback()).headers.get("location")).toBe("/?auth_error=sso");
      expect(spy).toHaveBeenCalledTimes(2);
    } finally {spy.mockRestore();}
  });

});
