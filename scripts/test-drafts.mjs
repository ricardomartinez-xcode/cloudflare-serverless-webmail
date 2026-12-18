import assert from "node:assert/strict";
import {randomBytes} from "node:crypto";

export async function verifyDrafts(page, width) {
  await page.reload({waitUntil:"networkidle"});
  await page.waitForSelector("#app-shell");
  const phrase = randomBytes(24).toString("base64url");
  const subject = "Informe local " + width;
  const text = "Prueba sintética de privacidad 🔐";
  const address = "draft@example.test";
  let leaked = false;
  const inspect = request => {
    const data = [request.url(),request.postData()].join(" ");
    if ([phrase,subject,text,address].some(value=>data.includes(value))) leaked = true;
  };
  page.on("request",inspect);
  const nav = async selector => {
    if (width===390 && !await page.locator("#app-shell[data-mobile-view=nav]").count()) await page.click("#menu-button");
    await page.click(selector);
  };
  await nav("#compose-button");
  await page.fill("#compose-to",address);
  await page.fill("#compose-subject",subject);
  await page.fill("#compose-text",text);
  await page.click("#draft-enable");
  await page.fill("#protect-value",phrase);
  await page.fill("#protect-confirm",phrase);
  await page.click("#protect-ok");
  const saved = page.locator("#draft-status").filter({hasText:"Borrador cifrado guardado"});
  await saved.waitFor();
  await page.fill("#compose-text",text+" actualizado");
  await saved.waitFor();
  assert.ok(await page.$eval("#composer-dialog",el=>el.scrollWidth<=el.clientWidth+1));
  await page.click("#composer-close");
  await page.waitForSelector("#composer-dialog",{state:"hidden"});
  const storage = await page.evaluate(async () => {
    const row = await new Promise((resolve,reject)=>{
      const req = indexedDB.open("relnets-drafts");
      req.onerror = reject;
      req.onsuccess = () => {
        const read = req.result.transaction("encrypted").objectStore("encrypted").getAll();
        read.onsuccess = () => { resolve(read.result[0]); req.result.close(); };
      };
    });
    return {keys:Object.keys(row).sort(),binary:row.cipher instanceof Uint8Array,revision:row.revision};
  });
  assert.deepEqual(storage.keys,["at","cipher","id","owner","revision"]);
  assert.ok(storage.binary && storage.revision>=2);
  await page.reload({waitUntil:"networkidle"});
  await page.waitForSelector("#app-shell");
  await nav("#drafts-open");
  await page.click("#draft-list .secondary-button");
  await page.fill("#protect-value","incorrect phrase");
  await page.click("#protect-ok");
  await page.getByText(/No se pudo abrir el borrador/).waitFor();
  await page.fill("#protect-value",phrase);
  await page.click("#protect-ok");
  await page.waitForSelector("#protect-dialog",{state:"hidden"});
  assert.equal(await page.inputValue("#compose-text"),text+" actualizado");
  assert.equal(await page.inputValue("#compose-to"),address);
  assert.equal(await page.inputValue("#compose-subject"),subject);
  page.once("dialog",dialog=>dialog.accept());
  await page.click("#discard-button");
  await page.waitForSelector("#composer-dialog",{state:"hidden"});
  await nav("#drafts-open");
  await page.getByText(/No hay borradores de este buzón/).waitFor();
  await page.click("#drafts-close");
  if (width===390 && await page.locator("#app-shell[data-mobile-view=nav]").count()) await page.click("#sidebar-close");
  page.off("request",inspect);
  assert.equal(leaked,false);
  console.log("Encrypted drafts OK",width,"autosave, reload, wrong phrase, restore, discard and local network boundary");
}
