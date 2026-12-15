import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";

// Real HTTP and virtual CTAP2, no real mailbox or provider credentials.
export async function testProtection(browser, origin, owner, previousSession, stageProbe) {
  const base = origin.replace("127.0.0.1","localhost");
  if (stageProbe) assert.equal(base,"https://relnets-mail-stage-20261214.ricardomartinez-e8c.workers.dev");
  else assert.match(base,/^http:\/\/localhost:\d+$/);
  const page = await browser.newPage({viewport:{width:1280,height:900}});
  page.setDefaultTimeout(stageProbe ? 25000 : 12000);
  const client = await page.context().newCDPSession(page);
  await client.send("WebAuthn.enable");
  await client.send("WebAuthn.addVirtualAuthenticator",{options:{
    protocol:"ctap2",transport:"internal",hasResidentKey:true,hasUserVerification:true,
    isUserVerified:true,automaticPresenceSimulation:true
  }});
  const errors = [];
  page.on("pageerror",e => errors.push(e.name));
  await page.route("**/*",route=>{
    if (new URL(route.request().url()).origin===base && new URL(route.request().url()).pathname !== "/api/messages/send") {
      if (!stageProbe) return route.continue();
      return route.fetch({maxRedirects:0,headers:{authorization:"Bearer "+stageProbe}}).then(response=>route.fulfill({response})).catch(()=>{ errors.push("Stage request failed"); return route.abort().catch(()=>{}); });
    }
    errors.push("Unexpected network request");
    return route.abort();
  });
  const status = async () => page.evaluate(async () => (await fetch("/api/auth/session")).status);
  async function startLogin() {
    await page.context().clearCookies();
    await page.goto(base + "/", {waitUntil:"networkidle"});
    await page.selectOption("#login-domain", "mailbox.test");
    await page.fill("#login-identifier",owner.identifier);
    await page.click("#show-recovery");
    assert.equal(await page.inputValue("#recovery-domain"), "mailbox.test");
    assert.equal(await page.inputValue("#recovery-identifier"), owner.identifier);
    await page.click("#auth-back-login");
    await page.selectOption("#login-domain", "mailbox.test");
    await page.fill("#login-identifier",owner.identifier);
    await page.fill("#login-password",owner.password);
    await page.click("#login-submit");
  }
  await startLogin();
  await page.click("#compose-button");
  // openComposer schedules recipient focus on the next frame.
  await page.waitForFunction(() => document.activeElement === document.getElementById("compose-to"));
  const message = "Informe sintético. Prueba de privacidad sin envío. <b>texto</b>";
  const phrase = randomBytes(24).toString("base64url");
  await page.fill("#compose-text",message);
  assert.equal(await page.inputValue("#compose-text"), message);
  await page.click("#seal-text");
  await page.locator("#protect-dialog[open]").waitFor();
  await page.fill("#protect-value",phrase);
  await page.fill("#protect-confirm",phrase);
  await page.click("#protect-ok");
  await page.waitForSelector("#protect-dialog",{state:"hidden"});
  const armored = await page.inputValue("#compose-text");
  assert.ok(armored.startsWith("-----BEGIN PGP MESSAGE-----") && !armored.includes(message));
  assert.ok(await page.isDisabled("#compose-attachments"));
  await page.keyboard.press("Escape");
  await page.evaluate(text=>{
    const body=document.createElement("section");
    document.body.prepend(body);
    window.mailProtection(()=>{throw Error()}).reading(body,{text},true);
  },armored);
  await page.locator(".message-tool").first().click();
  await page.fill("#protect-value","wrong test phrase");
  await page.click("#protect-ok");
  await page.getByText(/No se pudo descifrar/).waitFor();
  await page.fill("#protect-value",phrase);
  await page.click("#protect-ok");
  await page.locator("#protect-result").waitFor();
  assert.equal(await page.textContent("#protect-result"),message);
  assert.equal(await page.locator("#protect-result b").count(),0);
  await page.click("#protect-cancel");
  console.log("Browser OpenPGP round trip and wrong passphrase OK");
  await page.click(".account-group summary");
  await page.click("#privacy-button");
  await page.click("#show-factor");
  await page.fill("#protect-value",owner.password);
  await page.click("#protect-ok");
  await page.locator("#protect-result").waitFor();
  const rescue=await page.textContent("#protect-result");
  assert.ok(rescue?.length===43);
  await page.click("#protect-ok");
  await page.getByText("Verificación en dos pasos activada.",{exact:true}).waitFor();
  if (previousSession) await previousSession("/api/auth/session",401);
  await startLogin();
  await page.getByText("Usar clave de acceso",{exact:true}).waitFor();
  assert.equal(await status(),401);
  await page.click("#protect-ok");
  await page.locator("#compose-button").waitFor();
  assert.equal(await status(),200);
  await startLogin();
  const pending = page.waitForRequest(req => new URL(req.url()).pathname==="/api/auth/factor");
  await page.click("#protect-recover");
  await page.fill("#protect-value",rescue);
  await page.click("#protect-ok");
  await page.locator("#compose-button").waitFor();
  assert.equal(await status(),200);
  assert.deepEqual(await page.evaluate(async ()=>(await fetch("/api/account/factor")).json()),{enabled:false});
  const used = (await pending).postData();
  assert.equal(await page.evaluate(async body=>(await fetch("/api/auth/factor",{
    method:"POST",headers:{"content-type":"application/json"},body
  })).status,used),403);
  const events = await page.evaluate(async ()=>(await (await fetch("/api/account/sessions")).json()).events);
  for (const action of ["auth.mfa_enabled","auth.mfa_recovered"]) assert.ok(events.some(e=>e.action===action));
  assert.deepEqual(errors,[]);
  console.log("WebAuthn registration, password gate, verified login and rescue OK");
  await page.close();
}
