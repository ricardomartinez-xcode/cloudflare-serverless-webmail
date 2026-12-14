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
        return route.fulfill({contentType:"text/html", headers:{"content-security-policy":csp},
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
    const frame = page.frameLocator("iframe");
    await frame.locator("td").waitFor({timeout:12000});
    assert.equal(await frame.locator("form,input,iframe,script,[onload],[href],img[src]").count(), 0);
    assert.equal(await page.locator("iframe").getAttribute("sandbox"), "");
    assert.match(await page.locator(".reader-risk").textContent(), /Posible phishing.*otro dominio.*diferente/);
    await page.locator("summary").click();
    await page.locator("details button").click();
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
    console.log(width, "OK");
    await page.close();
  }
} finally { await browser.close(); }
