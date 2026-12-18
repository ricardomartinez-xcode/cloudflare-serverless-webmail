import assert from "node:assert/strict";

export async function testIndividual(browser,origin,width) {
  const page=await browser.newPage({viewport:{width,height:844}});
  const errors=[];
  page.setDefaultTimeout(8000);
  page.on("pageerror",err=>errors.push(err.name));
  let submitted=0;
  await page.route("**/*",route=>{
    const req=route.request(), url=new URL(req.url());
    if (url.origin==="https://challenges.cloudflare.com" && url.pathname==="/turnstile/v0/api.js") {
      return route.fulfill({contentType:"text/javascript",body:
        'window.turnstile={render:(id,opts)=>{if(opts.action==="signup") opts.callback("test-only-challenge");window.turnstile.reset=()=>opts.callback("second-challenge");return "mock"}}'});
    }
    if(url.origin!==origin) {errors.push("unexpected network");return route.abort();}
    if(url.pathname==="/api/auth/config") return route.fulfill({json:{
      individual:{domains:["relnets.com"],siteKey:"test-public"},
      mailDomains:["relnets.com","relead.com.mx"],sso:{enabled:false}
    }});
    if(url.pathname==="/api/auth/signup") {
      submitted++;
      const data=req.postDataJSON();
      if(req.method()!=="POST" || data.domain!=="relnets.com" || data.localPart!=="luna" ||
        data.recoveryEmail!=="luna@example.test") errors.push("wrong form");
      if(submitted===1) {
        if(data.password || data.turnstileToken!=="test-only-challenge") errors.push("premature password");
        return route.fulfill({status:202,json:{verificationRequired:true}});
      }
      if(data.verificationCode!=="012345ABCD" || data.turnstileToken!=="second-challenge" || !data.password)
        errors.push("verification missing");
      return route.fulfill({status:201,json:{address:"luna@relnets.com",codes:["one","two","three","four","five"]}});
    }
    return route.continue();
  });
  try {
    await page.goto(origin+"/");
    const verifyMenu = async (label) => {
      const nav = page.locator("#entry-nav");
      assert.ok(await nav.isVisible());
      assert.deepEqual(await nav.locator("a").allTextContents(),["Sign in","Sign up"]);
      assert.equal(await nav.locator("[aria-current=page]").textContent(),label);
      assert.ok(await page.locator(".mail-header").evaluate(el =>
        el.getBoundingClientRect().top>=0 && el.scrollWidth<=el.clientWidth &&
        el.querySelector("img").naturalWidth>0));
      assert.equal(await page.locator('link[rel="icon"][type="image/svg+xml"]').getAttribute("href"),"/brand/mail.svg");
      assert.ok(await page.locator(".auth-view").evaluate(el=>el.scrollWidth<=el.clientWidth));
    };
    await page.waitForSelector("#login-domain");
    await verifyMenu("Sign in");
    await page.click("#hosting-password-toggle");
    assert.equal(await page.getAttribute("#login-password","type"),"text");
    await page.click("#show-recovery");
    await page.waitForSelector("#recovery-code");
    await page.click("#auth-back-login");
    assert.equal(await page.getAttribute("#login-password","type"),"password");
    await page.click("#signup-link");
    await page.waitForSelector("#individual");
    await verifyMenu("Sign up");
    await page.click('#entry-nav a[href="/"]');
    await page.waitForSelector("#login-identifier");
    await page.click("#signup-prompt a");
    await page.waitForSelector("#individual");
    assert.equal(await page.locator("#domain option").count(),1);
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
    await page.fill("#local","Luna");
    await page.fill("#contact","luna@example.test");
    assert.equal(await page.getAttribute("#password","minlength"),"6");
    assert.equal(await page.getAttribute("#confirm","minlength"),"6");
    await page.fill("#password","short");
    assert.equal(await page.locator("#password").evaluate(el=>el.checkValidity()),false);
    await page.fill("#password","123abc");
    assert.equal(await page.locator("#password").evaluate(el=>el.checkValidity()),true);
    await page.fill("#confirm","wrong synthetic value");
    await page.click("#create");
    await page.waitForSelector("#signup-error");
    assert.equal(submitted,0);
    await page.fill("#confirm","123abc");
    await page.click("#create");
    await page.waitForSelector("#verification-code");
    assert.equal(submitted,1);
    await page.fill("#verification-code","012345ABCD");
    await page.click("#create");
    await page.waitForSelector("#recovery");
    assert.equal(submitted,2);
    assert.ok(await page.locator("#entry-nav").isHidden());
    assert.ok(await page.locator("#back").isHidden());
    assert.equal(await page.inputValue("#password"),"");
    assert.equal(await page.isDisabled("#continue"),true);
    assert.match(await page.textContent("#created"),/luna@relnets\.com/);
    await page.check("#saved");
    await page.click("#continue");
    await page.waitForSelector("#login-domain");
    assert.deepEqual(errors,[]);
    console.log("Individual signup UI OK",width);
  } finally {await page.close();}
}
