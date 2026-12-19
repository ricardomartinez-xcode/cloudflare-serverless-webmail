import { env } from "cloudflare:workers";
import { createExecutionContext } from "cloudflare:test";
import { expect, it, vi } from "vitest";
import worker from "../src/index";
import { bytesToBase64Url, hashPassword } from "../src/security";

const origin = "https://mail.relnets.com";
const path = "/api/account/oidc";
for (const realm of ["relnets-mail","RelNets"]) {
const issuer = "https://sso.relnets.com/realms/"+realm;
const enabled = {...env, OIDC_ISSUER:issuer,OIDC_CLIENT_ID:realm==="RelNets"?"relnets-mail":"relnets-mail-web", OIDC_ENABLED:"true", OIDC_CLIENT_SECRET:"synthetic-client"} as unknown as Env;

function call(route:string, method="GET", cookie="", csrf="", body?:object, settings=enabled) {
  return worker.fetch(new Request(origin+route,{method,headers:{
    origin,cookie,"x-csrf-token":csrf,"content-type":"application/json"
  },body:body ? JSON.stringify(body) : undefined}),settings,createExecutionContext());
}
const cookieOf = (r:Response) => r.headers.get("set-cookie")!.split(";")[0];

it(realm+" binds an explicit OIDC link to one recent local session and revokes federated access on unlink",async()=>{
  const id=crypto.randomUUID(), email="member-"+realm.toLowerCase()+"@relnets.com", password="a synthetic test phrase";
  const record=await hashPassword(password,100000), now=new Date().toISOString();
  const db=env.WEBMAIL_DB;
  await db.prepare(`INSERT INTO users
    (id,login,email,display_name,password_hash,password_salt,password_algorithm,password_iterations,
     global_role,status,must_change_password,created_at,updated_at)
    VALUES(?,?,?,'Member',?,?,'PBKDF2-HMAC-SHA-256',100000,'user','active',0,?,?)`)
    .bind(id,email,email,record.hash,record.salt,now,now).run();
  const mailbox=crypto.randomUUID();
  if (realm==="RelNets") {
    await db.batch([
      db.prepare("INSERT INTO mailboxes(id,local_part,address,status,plus_addressing,created_by_user_id,created_at,updated_at) VALUES(?,?,?,'active',1,?,?,?)").bind(mailbox,email.split("@")[0],email,id,now,now),
      db.prepare("INSERT INTO mailbox_members(mailbox_id,user_id,role,created_at,updated_at) VALUES(?,?,'owner',?,?)").bind(mailbox,id,now,now),
      db.prepare("INSERT INTO tenant_signups(user_id,mailbox_id,tenant_domain,verified_contact_hash,created_at) VALUES(?,?,'relnets.com',?,?)").bind(id,mailbox,"native:"+id,now)
    ]);
  }
  const login=()=>call("/api/auth/login","POST","","",{identifier:email,password});
  const native=await login(), cookie=cookieOf(native), other=cookieOf(await login());
  const csrf=(await native.json<{csrfToken:string}>()).csrfToken;
  const manage=(method:string)=>call(path,method,cookie,csrf);
  expect((await call(path,"POST",cookie)).status).toBe(403);
  expect((await call(path,"POST",cookie,csrf,undefined,env)).status).toBe(403);
  await expect((await manage("GET")).json()).resolves.toMatchObject({linked:false,action:"link",fresh:true});

  const pair=await crypto.subtle.generateKey({name:"RSASSA-PKCS1-v1_5",modulusLength:2048,
    publicExponent:new Uint8Array([1,0,1]),hash:"SHA-256"},true,["sign","verify"]) as CryptoKeyPair;
  const jwk=await crypto.subtle.exportKey("jwk",pair.publicKey);
  const encode=(value:unknown)=>bytesToBase64Url(new TextEncoder().encode(JSON.stringify(value)));
  const subject=crypto.randomUUID();
  let token="";
  const spy=vi.spyOn(globalThis,"fetch").mockImplementation(async url=>{
    if(String(url)===issuer+"/protocol/openid-connect/token") return Response.json({id_token:token});
    if(String(url)===issuer+"/protocol/openid-connect/certs") return Response.json({keys:[{...jwk,kid:"local"}]});
    throw new Error("Unexpected network");
  });
  async function flow(link:boolean, override:Record<string,unknown>={}) {
    const start=link ? await manage("POST") : await call("/api/auth/oidc/start");
    expect(start.status).toBe(link ? 200 : 302);
    const url=new URL(link ? (await start.json<{authorize:string}>()).authorize : start.headers.get("location")!);
    if(link) {
      expect(url.searchParams.get("prompt")).toBe("login");
      expect(url.searchParams.get("max_age")).toBe("0");
    }
    const seconds=Math.floor(Date.now()/1000);
    const input=encode({alg:"RS256",kid:"local"})+"."+encode({iss:issuer,aud:enabled.OIDC_CLIENT_ID,
      sub:subject,email,email_verified:true,nonce:url.searchParams.get("nonce"),iat:seconds,auth_time:seconds,
      exp:seconds+300,...override});
    const signature=await crypto.subtle.sign("RSASSA-PKCS1-v1_5",pair.privateKey,new TextEncoder().encode(input));
    token=input+"."+bytesToBase64Url(new Uint8Array(signature));
    return (session="")=>call("/api/auth/oidc/callback?code=synthetic&state="+url.searchParams.get("state"),
      "GET",cookieOf(start)+(session ? "; "+session : ""));
  }
  const denied=async (result:Promise<Response>)=>expect((await result).headers.get("location")).toBe("/?auth_error=sso");
  try {
    await denied((await flow(false))());
    await denied((await flow(true))(other));
    await denied((await flow(true))());
    for(const bad of [{email:"member@relead.com.mx"},{auth_time:0},{email_verified:false},{azp:"other"},{sub:123}]) {
      await denied((await flow(true,bad))(cookie));
    }
    await db.prepare("UPDATE users SET global_role='admin' WHERE id=?").bind(id).run();
    expect((await manage("POST")).status).toBe(403);
    await db.prepare("UPDATE users SET global_role='user' WHERE id=?").bind(id).run();
    const pending=await flow(true);
    const pendingToken=token;
    const callback=await flow(true);
    expect((await callback(cookie)).headers.get("location")).toBe("/?sso_link=complete");
    await denied(callback(cookie));
    expect((await manage("POST")).status).toBe(405);
    if(realm==="RelNets") {
      await denied((await flow(false,{email:"member@example.test"}))());
      await denied((await flow(false,{email:"member@relnets.com.example.test"}))());
      await db.prepare("DELETE FROM mailbox_members WHERE mailbox_id=?").bind(mailbox).run();
      await denied((await flow(false))());
      await db.prepare("INSERT INTO mailbox_members(mailbox_id,user_id,role,created_at,updated_at) VALUES(?,?,'owner',?,?)").bind(mailbox,id,now,now).run();
    }
    const signed=await (await flow(false))();
    expect(signed.headers.get("location")).toBe("/");
    const session=signed.headers.getSetCookie().find(v=>v.startsWith("__Host-webmail_session="))!.split(";")[0];
    expect((await call("/api/auth/session","GET",session)).status).toBe(200);
    expect((await manage("DELETE")).status).toBe(200);
    expect((await call("/api/auth/session","GET",session)).status).toBe(401);
    expect((await call("/api/auth/session","GET",other)).status).toBe(401);
    expect((await manage("GET")).status).toBe(200);
    token=pendingToken;
    await denied(pending(cookie));
    await denied((await flow(false))());
    expect(await db.prepare("SELECT count(*) AS n FROM audit_logs WHERE actor_user_id=? AND action IN ('auth.oidc_linked','auth.oidc_unlinked')").bind(id).first("n")).toBe(2);
    const fresh=await login();
    const freshCookie=cookieOf(fresh), freshCsrf=(await fresh.json<{csrfToken:string}>()).csrfToken;
    await db.prepare("UPDATE sessions SET created_at='2020-01-01' WHERE user_id=?").bind(id).run();
    expect((await call(path,"POST",freshCookie,freshCsrf)).status).toBe(403);
  } finally {spy.mockRestore();}
});

}
