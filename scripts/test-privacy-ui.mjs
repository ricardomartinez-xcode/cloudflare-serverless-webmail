import assert from "node:assert/strict";

// Only the data responses are synthetic. The app, reader and CSS come from local Wrangler.
export async function verifyPrivacyPanel(page, origin, width) {
  const profileRoute = origin + "/api/preferences/privacy";
  let current = {profile:"balanced", revision:0};
  const updates = [];
  let conflict = false;
  let unavailable = false;
  const message = {
    id:"abc", subject:"Informe", sender:"sender@example.test", replyTo:"support@other.test", direction:"inbound", receivedAt:"2026-12-14T01:02:03Z", isRead:true, hasHtml:true,
    text:"Informe de prueba", html:'<p>Informe</p><img src="https://assets.test/example.png"><a href="https://news.test/?utm_source=email">Inicio</a>'
  };
  let role = "owner";
  await page.route(origin + "/api/auth/session", route => route.fulfill({json:{
    internalDomains:["mailbox.test"],summaries:true,user:{id:"test",login:"test",email:"test@mailbox.test"},csrfToken:"synthetic",
    mailboxes:[{id:"abc",address:"test@mailbox.test",role,status:"active"}]
  }}));
  await page.route(origin + "/api/messages?*", route => route.fulfill({json:{mailboxId:"abc",storage:{usedBytes:19*1048576,limitBytes:20*1048576},messages:[message],totalCount:1}}));
  const summaryRequests = [];
  await page.route(origin + "/api/messages/abc/summary",route=>{
    const request=route.request();
    summaryRequests.push([request.method(),request.headers()["x-csrf-token"],request.postDataJSON()]);
    return route.fulfill({json:{summary:"Resumen sintético."}});
  });
  await page.route(origin + "/api/messages/abc", route => route.fulfill({json:message}));
  await page.route(profileRoute, route => {
    const request = route.request();
    if (unavailable) return route.fulfill({status:503,json:{error:"Unavailable"}});
    if (request.method() === "PUT") {
      if (conflict) return route.fulfill({status:409,json:{error:"El perfil cambió en otra sesión."}});
      const data = request.postDataJSON();
      updates.push([request.headers()["x-csrf-token"],data]);
      current = {profile:data.profile,revision:current.revision+1};
    }
    return route.fulfill({json:current});
  });
  const time = "2026-12-14T01:02:03Z";
  const devices = [
    {current:true, device:"Safari · iOS", createdAt:time, lastSeenAt:time},
    {current:false, device:"Firefox · Linux", id:"first", createdAt:time, lastSeenAt:time},
    {current:false, device:"Chrome · Android", id:"second", createdAt:time, lastSeenAt:time}
  ];
  let sso = {enabled:false,linked:false,action:null,fresh:false};
  await page.route(origin + "/api/account/oidc", route => route.fulfill({json:sso}));
  const revocations = [];
  let offline = false;
  await page.route(origin + "/api/account/sessions", route => {
    const request = route.request();
    if (offline) return route.fulfill({status:503,json:{error:"Unavailable"}});
    if (request.method() === "POST") {
      const {target} = request.postDataJSON();
      revocations.push([target,request.headers()["x-csrf-token"]]);
      const removed = target === "others" ? devices.splice(1) : devices.splice(devices.findIndex(d => d.id === target),1);
      return route.fulfill({json:{revoked:removed.length}});
    }
    return route.fulfill({json:{sessions:devices,events:[{action:"auth.login_failed",at:time}]}});
  });
  await page.reload({waitUntil:"networkidle"});
  const mobile = width === 390;
  if (mobile) await page.locator("#menu-button").click({timeout:5000});
  assert.equal(await page.locator("#storage-usage").textContent(),"Uso estimado: 19 de 20 MiB");
  assert.ok(await page.locator("#storage-warning").isVisible());
  assert.ok(await page.locator("#mailbox-storage").evaluate(el=>el.scrollWidth<=el.clientWidth));
  await page.locator(".account-group summary").click({timeout:5000});
  const open = async () => {
    await page.locator("#privacy-button").click({timeout:5000});
    await page.locator("#privacy-save:enabled").waitFor({timeout:5000});
    assert.ok(await page.locator("#privacy-dialog").evaluate(d => d.scrollWidth <= d.clientWidth));
  };
  await open();
  assert.equal(await page.locator("#privacy-choices input:checked").inputValue(),"balanced");
  await page.locator("#show-sessions").click();
  await page.getByText("Esta sesión · Safari · iOS").waitFor({timeout:5000});
  await page.getByText(/acceso centralizado está desactivado/).waitFor({timeout:5000});
  assert.ok(await page.locator("#oidc-action").isHidden());
  sso = {enabled:true,linked:false,action:"link",fresh:true};
  await page.locator("#session-refresh").click();
  await page.getByRole("button",{name:"Vincular RelNets SSO",exact:true}).waitFor({timeout:5000});
  assert.equal(await page.locator("#session-list .current-session button").count(),0);
  assert.equal(await page.locator("#session-list li").count(),3);
  assert.ok(await page.getByText("Intento de acceso fallido").isVisible());
  assert.ok(await page.locator("#privacy-dialog").evaluate(d => d.scrollWidth <= d.clientWidth));
  const firefox = page.getByRole("button",{name:"Cerrar sesión en Firefox · Linux"});
  await firefox.click();
  assert.deepEqual(revocations,[]);
  page.once("dialog",d => d.accept());
  await firefox.click();
  await page.getByText(/Sesiones cerradas/).waitFor({timeout:5000});
  await page.locator("#session-refresh:enabled").waitFor({timeout:5000});
  assert.equal(await page.locator("#session-list li").count(),2);
  page.once("dialog",d => d.accept());
  await page.locator("#revoke-others").click();
  await page.locator("#session-refresh:enabled").waitFor({timeout:5000});
  assert.deepEqual(revocations,[["first","synthetic"],["others","synthetic"]]);
  assert.equal(await page.locator("#session-list li").count(),1);
  assert.ok(await page.locator("#revoke-others").isHidden());
  offline = true;
  await page.locator("#session-refresh").click();
  await page.getByText(/No se pudieron consultar las sesiones/).waitFor({timeout:5000});
  assert.equal(await page.locator("#session-list li").count(),0);
  offline = false;
  await page.locator("#session-refresh").click();
  await page.getByText("Esta sesión · Safari · iOS").waitFor({timeout:5000});
  await page.locator("#show-privacy").click();
  await page.keyboard.press("Escape");
  assert.equal(await page.locator("#privacy-dialog").isVisible(), false);
  await open();
  await page.locator('[value="maximum"]').check();
  await page.locator("#privacy-save").click();
  await page.locator("#privacy-dialog").waitFor({state:"hidden"});
  assert.deepEqual(updates,[["synthetic",{profile:"maximum",revision:0}]]);
  if (mobile) await page.locator("#sidebar-close").click();
  await page.locator(".message-card").first().click({timeout:5000});
  await page.locator(".message-body pre").waitFor({timeout:5000});
  const summarize = page.getByRole("button",{name:"Resumir con Workers AI"});
  await summarize.click({timeout:5000});
  await page.click("#protect-cancel");
  assert.deepEqual(summaryRequests,[]);
  await summarize.click();
  await page.click("#protect-ok");
  await page.locator("#protect-result").waitFor({timeout:5000});
  assert.equal(await page.textContent("#protect-result"),"Resumen sintético.");
  assert.deepEqual(summaryRequests,[["POST","synthetic",{consent:true}]]);
  await page.click("#protect-cancel");
  assert.equal(await page.locator(".message-html-frame").getAttribute("srcdoc"),null);
  const sends=[];
  await page.route(origin+"/api/messages/send",async route=>{
    const req=route.request();
    const data=await new Response(req.postDataBuffer(),{headers:{"content-type":req.headers()["content-type"]}}).formData();
    sends.push([req.headers()["x-csrf-token"],...["mailboxId","to","subject","text"].map(k=>data.get(k))]);
    return route.fulfill({json:{accepted:true}});
  });
  const ask=page.locator(".message-body .assistant-toggle");
  const assistant=page.locator("#assistant");
  const chat=async text=>{
    await page.fill("#assistant-input",text);
    await page.press("#assistant-input","Enter");
  };
  await ask.click();
  await chat("Resume este correo");
  assert.deepEqual(summaryRequests.length,1);
  await assistant.getByText("Autorizar resumen",{exact:true}).click();
  await assistant.getByText(/Sugerencia de IA/).waitFor({timeout:5000});
  assert.deepEqual(summaryRequests[1],["POST","synthetic",{consent:true,task:"summary"}]);
  await chat("¿Qué fecha indica el mensaje?");
  assert.equal(summaryRequests.length,2);
  await assistant.getByText("Autorizar consulta",{exact:true}).click();
  await assistant.getByText(/Sugerencia de IA/).nth(1).waitFor({timeout:5000});
  assert.deepEqual(summaryRequests[2],["POST","synthetic",{consent:true,task:"question",question:"¿Qué fecha indica el mensaje?"}]);
  await chat("envía a ana@example.test");
  await chat("Informe mensual");
  await chat("Te comparto las fechas.");
  assert.ok(await assistant.evaluate(node=>node.scrollWidth<=node.clientWidth));
  assert.equal(await page.locator("#composer-dialog").isHidden(),true);
  await assistant.getByText("Revisar borrador").click();
  assert.equal(await page.inputValue("#compose-to"),"ana@example.test");
  assert.equal(await page.inputValue("#compose-subject"),"Informe mensual");
  assert.equal(await page.inputValue("#compose-text"),"Te comparto las fechas.");
  assert.deepEqual(sends,[]);
  await page.fill("#compose-to","ana@example.test, local@mailbox.test");
  await page.click("#send-button");
  assert.match(await page.locator("#compose-error").textContent(),/mensajes separados/);
  assert.deepEqual(sends,[]);
  await page.fill("#compose-to","ana@example.test");
  await page.click("#send-button");
  await page.locator("#composer-dialog").waitFor({state:"hidden",timeout:5000});
  assert.deepEqual(sends,[["synthetic","abc","ana@example.test","Informe mensual","Te comparto las fechas."]]);
  const changes=[];
  await page.route(origin+"/api/messages/bulk",route=>{
    changes.push(route.request().postDataJSON());
    return route.fulfill({json:{updated:1}});
  });
  await ask.click();
  assert.equal(await assistant.getByText("Informe mensual").count(),0);
  await chat("Organizar");
  await assistant.getByText("Mover a spam",{exact:true}).click();
  await assistant.getByText("Cancelar",{exact:true}).click();
  assert.deepEqual(changes,[]);
  await page.click("#assistant-close");
  const reply = page.getByRole("button",{name:"Responder",exact:true});
  let prompt;
  page.once("dialog", d => { prompt = d.message(); return d.dismiss(); });
  await reply.click({timeout:5000});
  assert.match(prompt, /sender@example\.test\nDestino: support@other\.test/);
  assert.ok(await page.locator("#composer-dialog").isHidden());
  page.once("dialog", d => d.accept());
  await reply.click({timeout:5000});
  assert.equal(await page.locator("#compose-to").inputValue(),"support@other.test");
  await page.keyboard.press("Escape");
  await page.locator("#composer-dialog").waitFor({state:"hidden",timeout:5000});
  await page.locator(".html-toggle").click();
  assert.equal(await page.locator(".message-html-frame").getAttribute("sandbox"),"");
  assert.ok(await page.locator(".message-html-frame").isVisible());
  if (mobile) {
    await page.locator("#reader-back").click();
    await page.locator("#menu-button").click();
  }
  await open();
  assert.equal(await page.locator("#privacy-choices input:checked").inputValue(),"maximum");
  await page.locator("#privacy-reset").click();
  await page.locator("#privacy-save").click();
  await page.locator("#privacy-dialog").waitFor({state:"hidden"});
  assert.deepEqual(updates[1],["synthetic",{profile:"balanced",revision:1}]);
  await open();
  conflict = true;
  await page.locator('[value="compatibility"]').check();
  await page.locator("#privacy-save").click();
  await page.getByText("El perfil cambió en otra sesión.").waitFor({timeout:5000});
  assert.equal(await page.locator("#privacy-save").isDisabled(),true);
  await page.locator("#privacy-close").click();
  await page.locator("#privacy-dialog").waitFor({state:"hidden",timeout:5000});
  unavailable = true;
  await page.locator("#privacy-button").click();
  await page.getByText(/No se pudo leer tu perfil/).waitFor({timeout:5000});
  assert.equal(await page.locator("#privacy-save").isDisabled(),true);
  assert.equal(await page.locator(".message-html-frame").getAttribute("srcdoc"),null);
  // The native close event is dispatched after the dialog becomes hidden.
  await page.evaluate(() => {
    window.privacyClosed = new Promise(resolve =>
      document.getElementById("privacy-dialog").addEventListener("close", () => resolve(true), {once:true}));
  });
  await page.locator("#privacy-close").click();
  await page.waitForFunction(() => window.privacyClosed, null, {timeout:5000});
  assert.ok(await page.locator("#privacy-dialog").isHidden());
  unavailable = false;
  conflict = false;
  message.replyTo = "first@example.test;second@example.test";
  await page.reload({waitUntil:"networkidle"});
  await page.locator(".message-card").first().click({timeout:5000});
  await reply.click({timeout:5000});
  await page.getByText(/Dirección de respuesta ambigua/).waitFor({timeout:5000});
  assert.ok(await page.locator("#composer-dialog").isHidden());
  await ask.click();
  await chat("Marcar como no leídos");
  await assistant.getByText("Confirmar cambio").click();
  await page.getByText(/1 mensajes marcados como no leídos/).waitFor({timeout:5000});
  assert.deepEqual(changes,[{mailboxId:"abc",ids:["abc"],action:"unread"}]);
  await page.locator(".message-card").first().click({timeout:5000});
  await ask.click();
  await chat("Archivar");
  assert.equal(changes.length,1);
  await assistant.getByText("Confirmar cambio").click();
  await page.getByText(/1 mensajes archivados/).waitFor({timeout:5000});
  assert.deepEqual(changes[1],{mailboxId:"abc",ids:["abc"],action:"archive"});
  await page.locator(".message-card").first().click({timeout:5000});
  await page.locator('[data-flag="star"]').click({timeout:5000});
  await page.getByText(/1 mensajes destacados/).waitFor({timeout:5000});
  assert.deepEqual(changes[2],{mailboxId:"abc",ids:["abc"],action:"star"});
  role = "readonly";
  await page.reload({waitUntil:"networkidle"});
  await page.locator(".message-card").first().click({timeout:5000});
  await page.locator(".message-body pre").waitFor({state:"attached",timeout:5000});
  assert.ok(await reply.isHidden());
  assert.equal(await page.locator("[data-flag]").count(),0);
  await ask.click();
  await chat("envía a ana@example.test");
  await assistant.getByText(/solo lectura/).waitFor({timeout:5000});
  assert.equal(sends.length,1);
  await chat("busca informe");
  assert.equal(await page.inputValue("#message-search"),"informe");
  console.log("Assistant, privacy and reply UI OK",width);
}
