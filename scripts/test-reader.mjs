import assert from "node:assert/strict";
import { chromium } from "playwright";
import fs from "node:fs";

const csp = fs.readFileSync("src/index.ts", "utf8").split("const CSP = [")[1].split("].join")[0]
  .match(/"[^"]+"/g).map(v => JSON.parse(v)).join("; ");
const browser = await chromium.launch({executablePath: process.env.CHROMIUM_PATH});
try {
  for (const width of [390, 1280]) {
    const page = await browser.newPage({ viewport: {width, height: 800} });
    const requests = [];
    await page.route("**/*", route => {
      const url = new URL(route.request().url());
      if (url.host === "reader.test" && url.pathname === "/") {
        return route.fulfill({contentType:"text/html; charset=utf-8", headers:{"content-security-policy":csp},
          body:'<script src="/purify.min.js"></script><script src="/reader.js"></script><main></main>'});
      }
      if (url.host === "reader.test" && ["/reader.js","/purify.min.js"].includes(url.pathname)) {
        return route.fulfill({path:"public"+url.pathname});
      }
      requests.push(url.href);
      return route.abort();
    });
    await page.goto("https://reader.test/");
    await page.evaluate(() => {
      const body = document.querySelector("main");
      const frame = document.createElement("iframe");
      const reader = window.mailReader.mount(body, frame, `
        <table><tr><td style="color:red;background-image:url(https://assets.test/bg)">Boletín</td></tr></table>
        <form><input type="password"></form><script>window.untrusted=true</script>
        <iframe src="https://assets.test/frame"></iframe>
        <div style="display:none"><img src="https://assets.test/hidden"></div>
        <img hidden src="https://assets.test/invisible">
        <img style="opacity:0" src="https://assets.test/transparent">
        <img width="1" src="https://assets.test/tiny"><img src="https://assets.test/open.gif">
        <img src="https://assets.test/banner.png" onload="void 0">
        <a href="https://site.test/path?sig=A%2BB">https://other.test/</a><a href="http://insecure.test">Otro</a>`);
      body.append(frame);
      window.mailReader.warning(body, {direction:"inbound",sender:"a@test",replyTo:"b@other.test"}, reader);
      window.open = url => { window.opened = url; };
    });
    const signals = await page.evaluate(() => {
      const analyze = html => {
        const reader = window.mailReader.mount(document.createElement("div"), document.createElement("iframe"),
          html, {}, "maximum");
        return window.mailReader.assess({text:"Boletín"}, reader);
      };
      return [
        analyze('<p>URGENTE confirma tu contra&#8203;seña</p><a href="https://other.test/">bank.test</a>'),
        analyze('<a href="https://bit.ly/demo">Ver</a>'.repeat(3)),
        analyze('<a href="https://café.test">Ver</a><a href="https://192.0.2.1">Ver</a>'),
        analyze('<a href="https://news.test/">NEWS.TEST</a><script>password</script>'),
        window.mailReader.assess({sender:"aa@test.test",replyTo:"bb@test.test"})
      ];
    });
    assert.deepEqual(signals.map(r => r.score), [75,20,40,0,10]);
    assert.equal(signals[0].level, "Posible phishing");
    assert.match(signals[1].reasons[0], /acortado/);
    assert.match(signals[2].reasons.join(" "), /internacionalizado.*Dirección IP/);
    assert.match(signals[4].reasons[0], /mismo dominio/);
    const frame = page.frameLocator("iframe");
    await frame.locator("td").waitFor({timeout:12000});
    assert.equal(await frame.locator("form,input,iframe,script,[onload],[href],img[src]").count(), 0);
    assert.equal(await page.locator("iframe").getAttribute("sandbox"), "");
    assert.match(await page.locator(".reader-risk").textContent(), /Posible phishing.*otro dominio.*diferente/);
    await page.locator(".reader-controls summary").click();
    let prompt;
    page.once("dialog", d => { prompt = d.message(); return d.dismiss(); });
    await page.locator("details button").click();
    assert.match(prompt, /dominio diferente.*\nDestino externo: site\.test/);
    assert.doesNotMatch(prompt, /sig=/);
    assert.equal(await page.evaluate(() => window.opened), undefined);
    page.once("dialog", d => d.accept());
    await page.locator("details button").click();
    assert.equal(await page.evaluate(() => window.opened), "https://site.test/path?sig=A%2BB");
    await page.locator(".reader-controls > button").click(); // default dismissal
    assert.deepEqual(requests, []);
    page.once("dialog", d => d.accept());
    await Promise.all([page.waitForEvent("requestfailed",{predicate: req => req.url() === "https://assets.test/banner.png",timeout:12000}),page.locator(".reader-controls > button").click()]);
    await page.waitForLoadState("load");
    assert.deepEqual(requests, ["https://assets.test/banner.png"]);
    // Explicit proxy consent produces data URLs only; a failed proxy never falls back.
    requests.length=0;
    await page.evaluate(()=>{
      const body=document.querySelector("main");
      body.replaceChildren();
      const frame=document.createElement("iframe");
      window.proxyAttempts=[];
      window.mailReader.mount(body,frame,
        '<img src="https://assets.test/logo.png"><img src="https://assets.test/missing.png">',{},"balanced",async url=>{
        window.proxyAttempts.push(url);
        if(url.endsWith("missing.png"))return new Response(null,{status:503});
        const raw=Uint8Array.from(atob("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII="),c=>c.charCodeAt(0));
        return new Response(raw,{headers:{"x-raster-type":"image/png"}});
      });
      body.append(frame);
    });
    assert.deepEqual(await page.evaluate(()=>window.proxyAttempts),[]);
    await page.getByText("Dominio de imágenes: assets.test.",{exact:false}).waitFor();
    let proxyPrompt="";
    page.once("dialog",d=>{proxyPrompt=d.message();return d.accept();});
    await page.getByRole("button",{name:/Cargar imágenes mediante proxy/}).click();
    assert.match(proxyPrompt,/\nassets\.test\n/);
    assert.doesNotMatch(proxyPrompt,/logo\.png|missing\.png/);
    await frame.locator("img[src^='data:image/png']").waitFor({timeout:12000});
    await page.getByText(/Imágenes no disponibles mediante proxy: 1/).waitFor();
    assert.deepEqual(await page.evaluate(()=>window.proxyAttempts),["https://assets.test/logo.png","https://assets.test/missing.png"]);
    assert.deepEqual(requests,[]);
    assert.equal(await frame.locator("img[src^='https:']").count(),0);
    // The CID never becomes a network address. Only the matching attachment ID is requested.
    requests.length = 0;
    const id = "80000000-0000-4000-8000-000000000001";
    const fileId = "80000000-0000-4000-8000-000000000002";
    const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=", "base64");
    const local = [];
    await page.route("https://reader.test/api/messages/" + id + "/inline/" + fileId, route => {
      local.push(route.request().method());
      return route.fulfill({body:png,contentType:"application/octet-stream",headers:{"x-raster-type":"image/png"}});
    });
    await page.evaluate(({id,fileId,size}) => {
      const body = document.querySelector("main");
      body.replaceChildren();
      const frame = document.createElement("iframe");
      const file = {id:fileId,contentId:"<logo@test>",byteSize:size,mimeType:"image/png",disposition:"inline"};
      const duplicate = {...file,contentId:"<duplicate>"};
      window.mailReader.mount(body, frame, `
        <img src="cid:logo%40test"><img src="cid:logo@test">
        <img src="cid:unlisted"><img src="cid:duplicate"><img src="cid:large">
        <img src="cid:invalid%"><img src="https://assets.test/news.png">`,
        {id,attachments:[file,duplicate,duplicate,{...file,contentId:"<large>",byteSize:524289}]});
      body.append(frame);
    }, {id,fileId,size:png.length});
    await frame.locator("img[src^='data:image/png']").first().waitFor({state:"attached",timeout:12000});
    assert.equal(await frame.locator("img[src]").count(), 2);
    assert.equal(await frame.locator("img[src]").first().evaluate(async img => {
      await img.decode();
      return img.naturalWidth;
    }), 1);
    assert.deepEqual(local, ["GET"]);
    assert.deepEqual(requests, []);
    assert.equal(await page.locator(".reader-controls > button").isEnabled(), true);
    for (const profile of ["maximum","balanced","compatibility"]) {
      const options = await page.evaluate(profile => {
        const body = document.querySelector("main");
        body.replaceChildren();
        const frame = document.createElement("iframe");
        const result = window.mailReader.mount(body, frame, `
          <a href="https://news.test/?utm_source=mail&amp;utm_campaign=launch">News</a>
          <a href="https://news.test/?utm_source=mail&amp;sig=a%2Bb">Signed</a>
          <a href="https://news.test/login?utm_source=mail">Path</a>
          <a href="https://news.test/?utm_source=mail#token">Fragment</a>
          <img src="https://assets.test/news.png"><script>void 0</script>`, {}, profile);
        body.append(frame);
        const initial = frame.hasAttribute("srcdoc");
        result.setVisible(true);
        return {initial, sandbox:frame.getAttribute("sandbox"), urls:result.links.map(u => u.href)};
      },profile);
      assert.equal(options.initial, profile !== "maximum");
      assert.equal(options.sandbox,"");
      assert.equal(options.urls[1], "https://news.test/?utm_source=mail&sig=a%2Bb");
      await page.locator(".reader-controls summary").click();
      const clean = page.getByRole("button",{name:"Abrir sin parámetros publicitarios"});
      assert.equal(await clean.count(),profile === "compatibility" ? 0 : 1);
      if (profile !== "compatibility") {
        page.once("dialog",d => d.accept());
        await clean.click();
        assert.equal(await page.evaluate(() => window.opened),"https://news.test/");
      }
      page.once("dialog",d => d.accept());
      await page.locator("details button").first().click();
      assert.equal(await page.evaluate(() => window.opened),"https://news.test/?utm_source=mail&utm_campaign=launch");
      assert.deepEqual(requests,[]);
    }
    await page.evaluate(() => {
      const body = document.querySelector("main");
      body.replaceChildren();
      const frame = document.createElement("iframe");
      window.mailReader.mount(body, frame, `
        <img src="https://allowed.test/logo.png">
        <img src="https://skipped.test/header.png">
        <img src="https://tracker.test/pixel.gif">`);
      body.append(frame);
    });
    await page.locator(".reader-controls summary").click();
    assert.equal(await page.getByRole("checkbox").count(), 2);
    await page.getByLabel("skipped.test").uncheck();
    await page.getByLabel("allowed.test").uncheck();
    assert.ok(await page.locator(".reader-controls > button").isDisabled());
    await page.getByLabel("allowed.test").check();
    page.once("dialog",d => d.accept());
    await Promise.all([page.waitForEvent("requestfailed",{predicate: req => req.url() === "https://allowed.test/logo.png",timeout:12000}),
      page.locator(".reader-controls > button").click()]);
    const markup = await page.locator("iframe").getAttribute("srcdoc");
    assert.match(markup, /img-src data: https:\/\/allowed\.test;/);
    assert.doesNotMatch(markup, /skipped\.test|tracker\.test/);
    assert.deepEqual(requests,["https://allowed.test/logo.png"]);
    console.log(width, "OK");
    await page.close();
  }
} finally { await browser.close(); }
