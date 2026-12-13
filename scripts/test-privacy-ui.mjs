import assert from "node:assert/strict";

// Only the data responses are synthetic. The app, reader and CSS come from local Wrangler.
export async function verifyPrivacyPanel(page, origin, width) {
  const profileRoute = origin + "/api/preferences/privacy";
  let current = {profile:"balanced", revision:0};
  const updates = [];
  let conflict = false;
  let unavailable = false;
  const message = {
    id:"abc", subject:"Informe", sender:"sender@example.test", isRead:true, hasHtml:true,
    text:"Informe de prueba", html:'<p>Informe</p><img src="https://assets.test/example.png"><a href="https://news.test/?utm_source=email">Inicio</a>'
  };
  await page.route(origin + "/api/auth/session", route => route.fulfill({json:{
    user:{id:"test",login:"test",email:"test@mailbox.test"},csrfToken:"synthetic",
    mailboxes:[{id:"abc",address:"test@mailbox.test",role:"readonly",status:"active"}]
  }}));
  await page.route(origin + "/api/messages?*", route => route.fulfill({json:{messages:[message],totalCount:1}}));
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
  await page.reload({waitUntil:"networkidle"});
  const mobile = width === 390;
  if (mobile) await page.locator("#menu-button").click({timeout:5000});
  await page.locator(".account-group summary").click({timeout:5000});
  const open = async () => {
    await page.locator("#privacy-button").click({timeout:5000});
    await page.locator("#privacy-save:enabled").waitFor({timeout:5000});
    assert.ok(await page.locator("#privacy-dialog").evaluate(d => d.scrollWidth <= d.clientWidth));
  };
  await open();
  assert.equal(await page.locator("#privacy-choices input:checked").inputValue(),"balanced");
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
  assert.equal(await page.locator(".message-html-frame").getAttribute("srcdoc"),null);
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
  unavailable = true;
  await page.locator("#privacy-button").click();
  await page.getByText(/No se pudo leer tu perfil/).waitFor({timeout:5000});
  assert.equal(await page.locator("#privacy-save").isDisabled(),true);
  assert.equal(await page.locator(".message-html-frame").getAttribute("srcdoc"),null);
  await page.locator("#privacy-close").click();
  console.log("Privacy UI OK",width);
}
