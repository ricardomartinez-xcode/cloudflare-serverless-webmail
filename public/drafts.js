"use strict";

// Only encrypted envelopes and opaque routing metadata persist in this browser.
// Never share this passphrase with Mail, the recipient or the assistant.
window.mailDrafts = function({state, elements, mailbox, protection, openComposer, optional, toast}) {
  const byId = id => document.getElementById(id);
  const dialog = byId("drafts-dialog"), list = byId("draft-list");
  const enable = byId("draft-enable"), status = byId("draft-status");
  const fields = ["to","cc","bcc","subject","text"];
  const limit = 512 * 1024;
  let current = null;
  function scope() {
    const box = mailbox();
    if (!state.session?.user?.id || box?.status !== "active" || !["owner","member"].includes(box.role)) return null;
    return state.session.user.id + "/" + box.id;
  }
  async function transact(owner, mode, action) {
    if (!owner || owner !== scope()) throw Error();
    const db = await new Promise((resolve,reject)=>{
      const req = indexedDB.open("relnets-drafts",1);
      req.onupgradeneeded = () => {
        const store = req.result.createObjectStore("encrypted",{keyPath:["owner","id"]});
        store.createIndex("owner","owner");
      };
      req.onerror = () => reject(Error());
      req.onsuccess = () => resolve(req.result);
    });
    try {
      if (scope() !== owner) throw Error();
      return await new Promise((resolve,reject)=>{
        let result;
        const tx = db.transaction("encrypted",mode);
        tx.onabort = () => reject(Error());
        tx.oncomplete = () => resolve(result);
        action(tx.objectStore("encrypted"), value => { result=value; }, () => tx.abort());
      });
    } finally { db.close(); }
  }
  // Compare and write inside a single transaction, including across tabs.
  async function change(draft, cipher) {
    const {owner,id,revision} = draft;
    const next = await transact(owner,"readwrite",(store,done,abort)=>{
      const req = store.get([owner,id]);
      req.onsuccess = () => {
        if ((req.result?.revision ?? 0) !== revision ||
            scope() !== owner || (cipher && current !== draft)) return abort();
        if (!cipher) { store.delete([owner,id]); return; }
        const save = () => {
          store.put({owner,id,revision:revision+1,at:Date.now(),cipher});
          done(revision+1);
        };
        if (revision) return save();
        const count = store.index("owner").count(owner);
        count.onsuccess = () => count.result < 10 ? save() : abort();
      };
    });
    if (cipher) draft.revision = next;
  }
  function active(draft) {
    return draft === current && draft.owner === scope() && elements.dialog.open;
  }
  function queue(draft, force=false) {
    clearTimeout(draft.timer);
    draft.work = draft.work.then(async () => {
      if (!active(draft)) return false;
      if (!force && !draft.dirty) return true;
      const version = draft.edits;
      status.textContent = "Cifrando borrador…";
      const payload = JSON.stringify({
        owner:draft.owner, id:draft.id, revision:draft.revision+1,
        request:state.composeRequestId, sealed:elements.text.readOnly, files:state.composeFiles.length > 0,
        ...Object.fromEntries(fields.map(name => [name,elements[name].value]))
      });
      if (new TextEncoder().encode(payload).length > limit) {
        status.textContent = "Sin guardar. El borrador supera 512 KiB.";
        return false;
      }
      const pgp = await import("/openpgp-6.3.3.mjs");
      if (!active(draft)) return false;
      const cipher = await pgp.encrypt({message:await pgp.createMessage({text:payload}),
        passwords:[draft.password],format:"binary",config:{preferredSymmetricAlgorithm:pgp.enums.symmetric.aes256}});
      if (!active(draft)) return false;
      await change(draft,cipher);
      if (!active(draft)) return false;
      draft.dirty = version !== draft.edits;
      status.textContent = draft.dirty ? "Cambios pendientes…" : "Borrador cifrado guardado aquí · Sin adjuntos";
      return true;
    }).catch(()=>{
      if (active(draft)) status.textContent = "Sin guardar. Revisa el espacio, el límite de 10 borradores y los cambios en otras pestañas.";
      return false;
    });
    return draft.work;
  }
  function dirty() {
    if (!current) return;
    const draft = current;
    draft.edits++;
    draft.dirty = true;
    status.textContent = "Cambios pendientes…";
    clearTimeout(draft.timer);
    draft.timer = setTimeout(()=>queue(draft),1400);
  }
  function clear() {
    if (current) {
      clearTimeout(current.timer);
      current.password = "";
      current = null;
    }
    enable.hidden = false;
    status.textContent = "";
    list.replaceChildren();
    if (dialog.open) dialog.close();
  }
  function start(owner,id,password,revision) {
    enable.hidden = true;
    current = {owner,id,password,revision,dirty:false,edits:0,work:Promise.resolve(true)};
    status.textContent = "Borrador cifrado guardado aquí · Sin adjuntos";
  }
  enable.onclick = () => {
    const owner = scope(), request = state.composeRequestId;
    if (!owner || current) return;
    protection.draft(true,async (password,valid)=>{
      if (!valid() || request !== state.composeRequestId || !elements.dialog.open || owner !== scope()) throw Error();
      start(owner,crypto.randomUUID(),password,0);
      dirty();
      await queue(current);
    });
  };
  function restore(row) {
    protection.draft(false,async (password,valid)=>{
      const pgp = await import("/openpgp-6.3.3.mjs");
      const config = {maxDecompressedMessageSize:limit,maxArgon2MemoryExponent:16,allowUnauthenticatedMessages:false};
      const message = await pgp.readMessage({binaryMessage:row.cipher,config});
      const {data} = await pgp.decrypt({message,passwords:[password],format:"utf8",config});
      const saved = JSON.parse(data);
      if (!valid() || !dialog.open || scope() !== row.owner || saved.owner !== row.owner ||
          saved.id !== row.id || saved.revision !== row.revision || !/^[\da-f-]{36}$/i.test(saved.request) ||
          fields.some(name=>typeof saved[name] !== "string")) throw Error();
      dialog.close();
      openComposer();
      if (!elements.dialog.open) throw Error();
      state.composeRequestId = saved.request;
      for (const name of fields) elements[name].value = saved[name];
      optional(!!(saved.cc || saved.bcc));
      if (saved.sealed) {
        elements.text.readOnly = elements.attachments.disabled = byId("seal-text").disabled = true;
        byId("seal-text").textContent = "Texto cifrado con OpenPGP";
      }
      start(row.owner,row.id,password,row.revision);
      if (saved.files) toast("Vuelve a adjuntar los archivos antes de enviar.",true);
    });
  }
  async function browse() {
    const owner = scope();
    if (!owner) return;
    list.replaceChildren();
    if (!dialog.open) dialog.showModal();
    try {
      const rows = await transact(owner,"readonly",(store,done)=>{
        const req = store.index("owner").getAll(owner,10);
        req.onsuccess = () => done(req.result);
      });
      if (owner !== scope() || !dialog.open) return;
      if (!rows.length) list.textContent = "No hay borradores de este buzón en este navegador.";
      for (const row of rows.sort((a,b)=>b.at-a.at)) {
        const item = document.createElement("div");
        const resume = document.createElement("button"), remove = document.createElement("button");
        resume.className = "secondary-button";
        resume.textContent = "Abrir · " + new Date(row.at).toLocaleString("es-MX");
        resume.onclick = () => restore(row);
        remove.className = "text-button danger-text";
        remove.textContent = "Eliminar";
        remove.onclick = async () => {
          if (!confirm("¿Eliminar este borrador cifrado de este navegador?")) return;
          try { await change(row,null); if (dialog.open) await browse(); }
          catch { toast("No se eliminó. Vuelve a abrir Borradores.",true); }
        };
        item.append(resume,remove);
        list.append(item);
      }
    } catch { if (dialog.open) list.textContent = "Almacenamiento local no disponible."; }
  }
  byId("drafts-open").onclick = browse;
  byId("drafts-close").onclick = () => dialog.close();
  dialog.onclose = () => { if (!dialog.open) list.replaceChildren(); };
  elements.form.addEventListener("input",dirty);
  window.addEventListener("beforeunload",event=>{
    if (current?.dirty) { event.preventDefault(); event.returnValue = true; }
  });
  return {
    clear,dirty,enabled:()=>!!current,
    flush:async(force=false)=>!current || queue(current,force),
    async remove() {
      const draft = current;
      if (!draft) return true;
      clearTimeout(draft.timer);
      await draft.work;
      if (!active(draft)) return false;
      if (draft.revision) {
        try { await change(draft,null); }
        catch { return false; }
      }
      return true;
    }
  };
};
