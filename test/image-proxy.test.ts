import { describe,expect,it } from "vitest";
import { env } from "cloudflare:workers";
import { imageProxy, remoteImageUrl, containsRemoteImage, probeImageProxy } from "../src/image-proxy";
import type { Principal } from "../src/types";
const url="https://images.example.test/logo.png?asset=1";
const mailbox="ae3c7a10-2de1-4aac-8a6e-7202130e6101";
describe("message-scoped external image proxy",()=>{
  it("rejects unsafe destinations and parses only img src",async()=>{
    for(const x of ["http://images.example.test/a","https://127.0.0.1/a","https://[::1]/a","https://a.example.test:8443/a","https://u:p@images.example.test/a","https://images.example.test/tracking.gif","https://images.example.test/openpixel.gif"])expect(remoteImageUrl(x)).toBeNull();
    expect(remoteImageUrl(url)).toBe(url);
    expect(await containsRemoteImage('<img src="'+url+'">',url)).toBe(true);
    expect(await containsRemoteImage('<a href="'+url+'">link</a>',url)).toBe(false);
    expect(await containsRemoteImage('<!-- <img src="'+url+'"> -->',url)).toBe(false);
  });
  it("checks membership, stored reference, consent, operator allowlist and bounded private response",async()=>{
    const user=crypto.randomUUID(),id=crypto.randomUUID(),stamp=new Date().toISOString(),key="synthetic/proxy/"+id;
    await env.WEBMAIL_DB.prepare("INSERT INTO users(id,login,email,display_name,global_role,status,must_change_password,created_at,updated_at) VALUES(?,?,?,'Fixture','user','active',0,?,?)").bind(user,user,user+"@example.test",stamp,stamp).run();
    await env.WEBMAIL_DB.prepare("INSERT INTO mailbox_members(mailbox_id,user_id,role,created_at,updated_at) VALUES(?,?,'readonly',?,?)").bind(mailbox,user,stamp,stamp).run();
    await env.WEBMAIL_DB.prepare("INSERT INTO messages(id,mailbox_id,mailbox,direction,sender,envelope_sender,body_key,received_at,delivery_status) VALUES(?,?,'fixture@example.test','inbound','sender@example.test','sender@example.test',?,?,'received')").bind(id,mailbox,key,stamp).run();
    await env.MAIL_STORE.put(key,JSON.stringify({html:'<img src="'+url+'">',hasHtml:true,text:"fixture"}));
    const principal={user:{id:user,globalRole:"user"}} as Principal;
    const config:Record<string,string>={MAIL_IMAGE_PROXY_ENABLED:"true",MAIL_IMAGE_PROXY_HOSTS:"images.example.test",MAIL_ENGINE_TOKEN:"test-only",MAIL_ENGINE_ACCESS_CLIENT_ID:"synthetic-id",MAIL_ENGINE_ACCESS_CLIENT_SECRET:"synthetic-access"};
    const configured=new Proxy(env as Env,{get(t,p,r){return typeof p==="string"&&p in config?config[p]:Reflect.get(t,p,r)}});
    const request=(candidate=url,consent=true)=>new Request("https://mail.relnets.com/api/messages/"+id+"/remote-image",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({url:candidate,consent})});
    let count=0;
    const png=Uint8Array.from(atob("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII="),c=>c.charCodeAt(0));
    const origin=(async(input,init)=>{
      count++;
      expect(input).toBe("https://mail-engine.relnets.com/v1/image");
      expect(init?.redirect).toBe("manual");
      expect(new Request(input,init).redirect).toBe("manual");
      expect(JSON.parse(String(init?.body))).toEqual({url});
      return new Response(png,{headers:{"Content-Type":"image/png"}});
    }) as typeof fetch;
    try{
      expect((await imageProxy(request(),id,env,principal,origin)).status).toBe(503);
      await expect(imageProxy(request(),id,configured,{user:{id:crypto.randomUUID(),globalRole:"admin"}} as Principal,origin)).rejects.toMatchObject({status:403});
      expect((await imageProxy(request(url,false),id,configured,principal,origin)).status).toBe(403);
      expect((await imageProxy(request("https://images.example.test/different.png"),id,configured,principal,origin)).status).toBe(403);
      expect((await imageProxy(request("https://other.example.test/logo.png"),id,configured,principal,origin)).status).toBe(503);
      expect(count).toBe(0);
      const r=await imageProxy(request(),id,configured,principal,origin);
      expect(r.status).toBe(200);expect(r.headers.get("cache-control")).toContain("no-store");
      expect(r.headers.get("x-raster-type")).toBe("image/png");expect(new Uint8Array(await r.arrayBuffer())).toEqual(png);
      expect(count).toBe(1);
      let redirects=0;
      const redirect=(async(input,init)=>{
        redirects++;
        expect(new Request(input,init).redirect).toBe("manual");
        return new Response(null,{status:307,headers:{Location:"https://untrusted.example.test/"}});
      }) as typeof fetch;
      expect((await imageProxy(request(),id,configured,principal,redirect)).status).toBe(503);
      expect(redirects).toBe(1);
      await env.WEBMAIL_DB.prepare("UPDATE mail_proxy_budget SET attempts=12 WHERE bucket=?").bind("user:"+user).run();
      expect((await imageProxy(request(),id,configured,principal,origin)).status).toBe(429);
      expect(count).toBe(1);
    }finally{
      await env.WEBMAIL_DB.prepare("DELETE FROM messages WHERE id=?").bind(id).run();
      await env.WEBMAIL_DB.prepare("DELETE FROM mailbox_members WHERE user_id=?").bind(user).run();
      await env.WEBMAIL_DB.prepare("DELETE FROM users WHERE id=?").bind(user).run();
      await env.WEBMAIL_DB.prepare("DELETE FROM mail_proxy_budget WHERE bucket IN (?, 'global')").bind("user:"+user).run();
      await env.MAIL_STORE.delete(key);
    }
  });
});

describe("fixed image pilot diagnostic",()=>{
  it("uses only a fixed test URL, never follows redirects and caps daily requests",async()=>{
    const cfg:Record<string,string>={MAIL_ENGINE_TOKEN:"test-only",MAIL_ENGINE_ACCESS_CLIENT_ID:"test-id",MAIL_ENGINE_ACCESS_CLIENT_SECRET:"test-access"};
    const configured=new Proxy(env as Env,{get(t,p,r){return typeof p==="string"&&p in cfg?cfg[p]:Reflect.get(t,p,r)}});
    const png=Uint8Array.from(atob("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII="),c=>c.charCodeAt(0));
    let count=0;
    const mock=(async(url,init)=>{
      count++;
      expect(url).toBe("https://mail-engine.relnets.com/v1/image");
      expect(init?.redirect).toBe("manual");
      expect(JSON.parse(String(init?.body))).toEqual({url:"https://httpbin.org/image/png"});
      return new Response(png,{headers:{"Content-Type":"image/png"}});
    }) as typeof fetch;
    try{
      expect(await probeImageProxy(configured,mock)).toEqual({ok:true,status:200,bytes:png.length});
      await env.WEBMAIL_DB.prepare("UPDATE mail_proxy_budget SET attempts=3 WHERE bucket='diagnostic'").run();
      expect(await probeImageProxy(configured,mock)).toEqual({ok:false,status:429,bytes:0});
      expect(count).toBe(1);
    }finally{await env.WEBMAIL_DB.prepare("DELETE FROM mail_proxy_budget WHERE bucket='diagnostic'").run();}
  });
});
