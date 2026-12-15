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
        'window.turnstile={render:(id,opts)=>{if(opts.action==="signup") opts.callback("test-only-challenge");return "mock"}}'});
    }
    if(url.origin!==origin) {errors.push("unexpected network");return route.abort();}
    if(url.pathname==="/api/auth/config") return route.fulfill({json:{
      individual:{domains:["relnets.com","relead.com.mx"],siteKey:"test-public"},
      mailDomains:["relnets.com","relead.com.mx"],sso:{enabled:false}
    }});
    if(url.pathname==="/api/auth/signup") {
      submitted++;
      const data=req.postDataJSON();
      if(req.method()!=="POST" || data.domain!=="relead.com.mx" || data.localPart!=="luna" ||
        data.turnstileToken!=="test-only-challenge") errors.push("wrong form");
      return route.fulfill({status:201,json:{address:"luna@relead.com.mx",codes:["one","two","three","four","five"]}});
    }
    return route.continue();
  });
  try {
    await page.goto(origin+"/");
    await page.click("#signup-link");
    await page.waitForSelector("#individual");
    assert.equal(await page.locator("#domain option").count(),2);
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
    await page.fill("#local","Luna");
    await page.selectOption("#domain","relead.com.mx");
    await page.fill("#password","synthetic test phrase");
    await page.fill("#confirm","wrong synthetic value");
    await page.click("#create");
    await page.waitForSelector("#signup-error");
    assert.equal(submitted,0);
    await page.fill("#confirm","synthetic test phrase");
    await page.click("#create");
    await page.waitForSelector("#recovery");
    assert.equal(submitted,1);
    assert.equal(await page.inputValue("#password"),"");
    assert.equal(await page.isDisabled("#continue"),true);
    assert.match(await page.textContent("#created"),/luna@relead\.com\.mx/);
    await page.check("#saved");
    await page.click("#continue");
    await page.waitForSelector("#login-domain");
    assert.deepEqual(errors,[]);
    console.log("Individual signup UI OK",width);
  } finally {await page.close();}
}
