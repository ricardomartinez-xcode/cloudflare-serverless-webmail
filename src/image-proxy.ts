import { requireMailboxRole } from "./authorization";
import type { Principal } from "./types";
import { json, isUuid } from "./utils";

const LIMIT=2*1024*1024;
const HOST="https://mail-engine.relnets.com/v1/image";
const denied=()=>json({code:"image_proxy_unavailable",error:"Imagen externa no disponible mediante el proxy."},503);
export function proxyEnabled(env:Env):boolean {
  return env.MAIL_IMAGE_PROXY_ENABLED==="true";
}
export function remoteImageUrl(raw:string):string|null {
  if(raw.length>4096||!/^https:\/\//i.test(raw)||/[\s\\\u0000-\u001f\u007f]/.test(raw))return null;
  try {
    const u=new URL(raw);
    if(u.username||u.password||u.port||! /^(?:[a-z0-9-]+\.)+[a-z][a-z0-9-]*$/i.test(u.hostname))return null;
    if(/(?:openpixel|track(?:ing)?[./_-]|pixel[./_-]|\/open[./?]|list-manage\.com\/track)/i.test(u.href))return null;
    return u.href;
  }catch{return null}
}
async function boundedBody(body:ReadableStream<Uint8Array>|null,max:number):Promise<Uint8Array<ArrayBuffer>|null>{
  if(!body)return null;
  const reader=body.getReader(),out=new Uint8Array(max);
  let n=0;
  try{
    while(true){
      const {done,value}=await reader.read();
      if(done)return out.slice(0,n);
      if(n+value.length>max){await reader.cancel();return null;}
      out.set(value,n);n+=value.length;
    }
  }finally{reader.releaseLock()}
}
export async function containsRemoteImage(html:string,url:string):Promise<boolean>{
  let found=false;
  // HTMLRewriter parses inert bytes; no browser, DNS or external fetch.
  const transformed=new HTMLRewriter().on("img",{element(el){
    const src=el.getAttribute("src");
    if(src&&remoteImageUrl(src)===url)found=true;
  }}).transform(new Response(html,{headers:{"content-type":"text/html; charset=utf-8"}}));
  await transformed.arrayBuffer();
  return found;
}
async function reserve(env:Env,bucket:string,limit:number):Promise<boolean>{
  const day=new Date().toISOString().slice(0,10);
  const r=await env.WEBMAIL_DB.prepare(
    "INSERT INTO mail_proxy_budget(bucket,day,attempts) VALUES(?,?,1) ON CONFLICT(bucket) DO UPDATE SET day=excluded.day,attempts=CASE WHEN day=excluded.day THEN attempts+1 ELSE 1 END WHERE day<>excluded.day OR attempts<? RETURNING attempts"
  ).bind(bucket,day,limit).first();
  return !!r;
}
export async function imageProxy(request:Request,id:string,env:Env,principal:Principal,fetcher:typeof fetch=fetch):Promise<Response>{
  if(!proxyEnabled(env)||!env.MAIL_ENGINE_TOKEN||!env.MAIL_ENGINE_ACCESS_CLIENT_ID||!env.MAIL_ENGINE_ACCESS_CLIENT_SECRET)return denied();
  if(!isUuid(id)||request.headers.get("content-type")?.split(";")[0].trim()!=="application/json")return json({error:"Solicitud inválida"},400);
  const row=await env.WEBMAIL_DB.prepare("SELECT mailbox_id,body_key,is_deleted,is_spam FROM messages WHERE id=?").bind(id).first<{mailbox_id:string|null;body_key:string;is_deleted:number;is_spam:number}>();
  if(!row?.mailbox_id||row.is_deleted||row.is_spam)return json({error:"Not found"},404);
  await requireMailboxRole(env,principal,row.mailbox_id,["owner","member","readonly"]);
  try{
    const raw=await boundedBody(request.body,8192);
    if(!raw)return json({error:"Solicitud inválida"},400);
    const payload=JSON.parse(new TextDecoder().decode(raw));
    const url=typeof payload?.url==="string"&&payload.consent===true&&Object.keys(payload).length===2?remoteImageUrl(payload.url):null;
    if(!url)return json({error:"Imagen no autorizada"},403);
    const allowed=(env.MAIL_IMAGE_PROXY_HOSTS||"").split(",").map(s=>s.trim().toLowerCase()).filter(Boolean);
    if(!allowed.includes(new URL(url).hostname))return denied();
    const stored=await env.MAIL_STORE.get(row.body_key);
    if(!stored)return denied();
    if(stored.size>4*1024*1024){await stored.body.cancel();return denied();}
    const body=JSON.parse(await stored.text());
    if(typeof body.html!=="string"||!await containsRemoteImage(body.html,url))return json({error:"Imagen no autorizada"},403);
    if(!await reserve(env,"user:"+principal.user.id,12)||!await reserve(env,"global",60))return json({error:"Límite diario de imágenes alcanzado"},429);
    const r=await fetcher(HOST,{method:"POST",redirect:"manual",signal:AbortSignal.timeout(25_000),
      headers:{"Authorization":"Bearer "+env.MAIL_ENGINE_TOKEN,"CF-Access-Client-Id":env.MAIL_ENGINE_ACCESS_CLIENT_ID,"CF-Access-Client-Secret":env.MAIL_ENGINE_ACCESS_CLIENT_SECRET,"Content-Type":"application/json","Accept":"image/png"},
      body:JSON.stringify({url})});
    if(r.status!==200||r.headers.get("content-type")?.split(";")[0].trim()!=="image/png"){await r.body?.cancel().catch(()=>{});return denied();}
    const bytes=await boundedBody(r.body,LIMIT);
    if(!bytes||bytes.length<24||![137,80,78,71,13,10,26,10].every((v,i)=>bytes[i]===v))return denied();
    return new Response(bytes,{headers:{"Content-Type":"application/octet-stream","X-Raster-Type":"image/png","Cache-Control":"private, no-store","Content-Disposition":"attachment","X-Content-Type-Options":"nosniff"}});
  }catch{return denied()}
}

/** Admin-only pilot, fixed public fixture, independent of user-mail activation. */
export async function probeImageProxy(env:Env,fetcher:typeof fetch=fetch){
  if(!env.MAIL_ENGINE_TOKEN||!env.MAIL_ENGINE_ACCESS_CLIENT_ID||!env.MAIL_ENGINE_ACCESS_CLIENT_SECRET)
    return {ok:false,status:0,bytes:0};
  if(!await reserve(env,"diagnostic",3))return {ok:false,status:429,bytes:0};
  try{
    const r=await fetcher(HOST,{method:"POST",redirect:"manual",signal:AbortSignal.timeout(25000),
      headers:{"Authorization":"Bearer "+env.MAIL_ENGINE_TOKEN,"CF-Access-Client-Id":env.MAIL_ENGINE_ACCESS_CLIENT_ID,"CF-Access-Client-Secret":env.MAIL_ENGINE_ACCESS_CLIENT_SECRET,"Content-Type":"application/json","Accept":"image/png"},
      body:JSON.stringify({url:"https://httpbin.org/image/png"})});
    if(r.status!==200||r.headers.get("content-type")?.split(";")[0].trim()!=="image/png"){
      await r.body?.cancel().catch(()=>{});return {ok:false,status:r.status,bytes:0};
    }
    const b=await boundedBody(r.body,LIMIT);
    const ok=!!b&&b.length>=24&&[137,80,78,71,13,10,26,10].every((v,i)=>b[i]===v);
    return {ok,status:r.status,bytes:ok?b!.length:0};
  }catch{return {ok:false,status:0,bytes:0};}
}
