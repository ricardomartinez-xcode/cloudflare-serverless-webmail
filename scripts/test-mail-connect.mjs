import {verifyDrafts} from "./test-drafts.mjs";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import PostalMime from "postal-mime";

export async function verifyMailConnect(browser, origin, credentials) {
  const base = origin.replace("127.0.0.1", "localhost");
  assert.match(base, /^http:\/\/localhost:\d+$/);
  for (const width of [390, 1280]) {
    const page = await browser.newPage({viewport: {width, height: 844}});
    page.setDefaultTimeout(12000);
    const errors = [];
    page.on("pageerror", e => errors.push(e.name));
    await page.route("**/*", route => {
      const url = new URL(route.request().url());
      if (url.origin === base && url.pathname !== "/api/messages/send") return route.continue();
      errors.push("Unexpected network request");
      return route.abort();
    });
    try {
      await page.goto(base + "/", {waitUntil:"networkidle"});
      await page.selectOption("#login-domain", "mailbox.test");
      await page.fill("#login-identifier", credentials.identifier);
      await page.fill("#login-password", credentials.password);
      await page.click("#login-submit");
      await page.waitForSelector("#app-shell");
      assert.equal(await page.evaluate(async () => (await fetch("/api/messages/import", {
        method: "POST", headers: {"Content-Type":"message/rfc822"}, body: "synthetic"
      })).status), 403);
      if (width === 390) await page.click("#menu-button");
      await page.click(".account-group summary");
      await page.click("#mail-connect-button");
      await page.waitForSelector("#mail-connect-dialog");
      assert.equal(await page.textContent("#mail-connect-destination"), "separate@mailbox.test");
      assert.ok(await page.$eval("#mail-connect-dialog .composer-fields", el => el.scrollWidth <= el.clientWidth + 1));
      await page.selectOption("#mail-connect-provider", "other");
      assert.ok(await page.isHidden("#mail-connect-help"));
      const subject = "Fixture " + width + " prueba de un asunto suficientemente largo para plegarse";
      const eml = Buffer.from([
        "From: sender@example.test", "To: separate@mailbox.test", "Bcc: hidden@example.test",
        "Reply-To: forged@example.test", "Subject: " + subject, "MIME-Version: 1.0",
        "Content-Type: text/plain; charset=UTF-8", "", "Texto histórico 📬"
      ].join("\r\n"));
      for (const expected of ["Copia importada en Archivados.", "Esta copia ya estaba importada."]) {
        await page.setInputFiles("#mail-connect-file", {name:"ejemplo.eml",mimeType:"message/rfc822",buffer:eml});
        await page.click("#mail-connect-submit");
        await page.getByText(expected,{exact:true}).waitFor();
      }
      await page.click("#transfer-guide summary");
      assert.equal(await page.getAttribute("#transfer-guide a","download"),"relnets-transfer.py");
      const batch = [eml, Buffer.from(eml.toString().replace(subject,"Second "+width))];
      await page.setInputFiles("#mail-connect-file",batch.map((buffer,i)=>({name:i+".eml",mimeType:"message/rfc822",buffer})));
      await page.click("#mail-connect-submit");
      await page.getByText("Importados · 1. Duplicados · 1. Pendientes · 0.",{exact:true}).waitFor();
      await page.click("#mail-connect-archive");
      await page.click("#filter-open");
      await page.fill("#filter-to","separate@mailbox.test");
      await page.selectOption("#filter-state","es:importado");
      await page.click("#filter-form button[type=submit]");
      await page.waitForFunction(()=>document.querySelector("#folder-summary").textContent.includes("es:importado"));
      await page.locator(".message-card").filter({hasText:subject}).click();
      await page.getByText(/Copia importada · Remitente no verificado/).waitFor();
      assert.equal(await page.getByRole("button",{name:"Responder", exact:true}).count(),0);
      await page.click(".message-body .assistant-toggle");
      await page.fill("#assistant-input","responder");
      await page.press("#assistant-input","Enter");
      await page.getByText(/No se puede responder a una copia/).waitFor();
      await page.click("#assistant-close");
      page.once("dialog", dialog => dialog.accept());
      const [download] = await Promise.all([page.waitForEvent("download"),page.click("#export-text-eml")]);
      const copy = await new PostalMime().parse(await readFile(await download.path()));
      assert.equal(copy.from.address,"sender@example.test");
      assert.equal(copy.to[0].address,"separate@mailbox.test");
      assert.equal(copy.subject, subject);
      assert.equal(copy.text.trim(),"Texto histórico 📬");
      assert.ok(!copy.bcc && !copy.replyTo && !copy.html && !copy.attachments.length);
      await verifyDrafts(page,width);
      assert.deepEqual(errors, []);
      console.log("Mail Connect OK", width, "CSRF, archive, deduplication, reply block and text export");
    } finally {
      await page.close();
    }
  }
}
