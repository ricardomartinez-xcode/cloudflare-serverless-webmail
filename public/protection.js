"use strict";

window.mailProtection = function(api) {
  const byId = name => document.getElementById("protect-" + name);
  const dialog = byId("dialog"), form = byId("form"), input = byId("value"), repeat = byId("confirm");
  const status = byId("status"), submit = byId("ok"), result = byId("result");
  let generation = 0;
  function reset() {
    generation++;
    form.reset();
    input.value = repeat.value = result.textContent = status.textContent = "";
    form.onsubmit = byId("recover").onclick = null;
  }
  byId("cancel").onclick = () => dialog.close();
  dialog.addEventListener("close", () => { if (!dialog.open) reset(); });
  function view(title, description, label, action, handler, options={}) {
    reset();
    const version = generation;
    const active = () => dialog.open && version === generation;
    byId("title").textContent = title;
    byId("description").textContent = description;
    byId("field").textContent = label;
    byId("label").hidden = input.disabled = !label;
    input.autocomplete = options.autocomplete || "off";
    byId("repeat").hidden = repeat.disabled = !options.repeat;
    result.hidden = !options.output;
    result.textContent = options.output || "";
    byId("recover").hidden = !options.recover;
    byId("recover").onclick = options.recover || null;
    byId("cancel").textContent = action ? "Cancelar" : "Cerrar";
    submit.textContent = action;
    submit.hidden = !action;
    submit.disabled = false;
    form.onsubmit = async event => {
      event.preventDefault();
      if (!handler || submit.disabled || !active()) return;
      if (options.repeat && (input.value.length<16 || input.value!==repeat.value)) {
        status.textContent = "Usa una frase única de al menos 16 caracteres y repítela igual.";
        return;
      }
      submit.disabled = true;
      const secret = input.value;
      input.value = repeat.value = "";
      status.textContent = "Procesando…";
      try {
        await handler(secret,active);
      } catch {
        if (active()) status.textContent = options.error || "No se pudo verificar. Cierra esta ventana y vuelve a empezar.";
      } finally { if (active()) submit.disabled=false; }
    };
    if (!dialog.open) dialog.showModal();
    (label ? input : action ? submit : result).focus();
  }

  const post = (path,body) => api(path,{method:"POST",body:JSON.stringify(body)});
  const factor = "/api/account/factor";
  async function passkey(options, create=false) {
    const publicKey = create ? PublicKeyCredential.parseCreationOptionsFromJSON(options)
      : PublicKeyCredential.parseRequestOptionsFromJSON(options);
    const credential = create ? await navigator.credentials.create({publicKey})
      : await navigator.credentials.get({publicKey});
    return credential.toJSON();
  }
  function manage() {
    view("Verificación en dos pasos","Consultando el estado…","","");
    const version = generation;
    api(factor).then(({enabled})=>{
      if (!dialog.open || version!==generation) return;
      const purpose = enabled ? "remove" : "enroll";
      const action = enabled ? "Desactivar" : "Activar";
      view("Clave de acceso",enabled
        ? "Activa. Para quitarla necesitas tu contraseña y la clave de acceso."
        : "Después de tu contraseña, confirma el acceso con la huella, el rostro o el PIN de tu dispositivo. Guarda el código de rescate fuera del correo.",
        "Contraseña actual","Continuar",async (password,active)=>{
          const challenge = await post(factor,{purpose,password});
          if (!active()) return;
          view(action + " segundo factor",enabled
            ? "Confirma con tu dispositivo. Se cerrarán las demás sesiones."
            : "Guarda este código único en tu gestor de contraseñas. No volverá a mostrarse. Permite quitar el segundo factor junto con tu contraseña. Se cerrarán las demás sesiones.",
            "",enabled ? "Confirmar" : "Ya lo guardé, activar",async (_,current)=>{
              const credential = await passkey(challenge.options,!enabled);
              if (!current()) return;
              const saved = await post(factor,{purpose,ticket:challenge.ticket,credential});
              if (current()) view("Clave de acceso",saved.enabled ? "Verificación en dos pasos activada." : "Verificación en dos pasos desactivada.","","");
            },{output:challenge.recovery});
        },{autocomplete:"current-password"});
    }).catch(()=>{if (version===generation) status.textContent="No se pudo consultar el estado.";});
  }

  function authenticate(challenge) {
    return new Promise((resolve,reject)=>{
      const cancel = () => reject(new Error("cancelled"));
      dialog.addEventListener("close",cancel,{once:true});
      async function finish(data,active) {
        if (!active()) return;
        const response = await post("/api/auth/factor",{ticket:challenge.ticket,...data});
        if (!active()) return;
        dialog.removeEventListener("close",cancel);
        dialog.close();
        resolve(response);
      }
      view("Confirma tu identidad","Usa la clave de acceso registrada para entrar en Mail.","","Usar clave de acceso",
        async (_,active)=>finish({credential:await passkey(challenge.options)},active),{
          recover:()=>view("Recuperar acceso","El código de rescate se usará una sola vez. Se quitará la clave perdida y se cerrarán las demás sesiones.",
            "Código de rescate","Recuperar", (code,active)=>finish({recovery:code.trim()},active))
        });
    });
  }

  function seal(field) {
    const before = field.value;
    view("Cifrar texto con OpenPGP","Solo se cifra el cuerpo. El asunto y los destinatarios quedan visibles. No uses tu contraseña de Mail. Comparte la frase por otro canal. No es recuperable.",
      "Frase para el destinatario","Cifrar",async (password,active)=>{
        const pgp = await import("/openpgp-6.3.3.mjs");
        const armored = await pgp.encrypt({message:await pgp.createMessage({text:before}),passwords:[password],
          format:"armored",config:{preferredSymmetricAlgorithm:pgp.enums.symmetric.aes256}});
        if (!active() || field.value!==before || armored.length>1900000) throw new Error();
        field.value = armored;
        field.readOnly = true;
        field.dispatchEvent(new Event("input",{bubbles:true}));
        document.getElementById("compose-attachments").disabled=true;
        document.getElementById("seal-text").textContent="Texto cifrado con OpenPGP";
        dialog.close();
      },{repeat:true,autocomplete:"new-password",error:"No se pudo cifrar el texto. Comprueba el tamaño."});
  }

  function reading(body,message,allowAI) {
    const encrypted = message.text.includes("-----BEGIN PGP MESSAGE-----");
    if (!encrypted && (!allowAI || !message.text || message.isDeleted)) return;
    const button=document.createElement("button");
    button.className="secondary-button message-tool";
    button.type="button";
    button.textContent=encrypted ? "Descifrar texto en este dispositivo" : "Resumir con Workers AI";
    body.prepend(button);
    button.onclick=()=>{
      if (encrypted) {
        view("Descifrar con OpenPGP","El resultado se muestra como texto local. El cifrado con frase no verifica al remitente.",
          "Frase compartida","Descifrar",async (password,active)=>{
            const pgp=await import("/openpgp-6.3.3.mjs");
            const config={maxDecompressedMessageSize:2000000,maxArgon2MemoryExponent:16,allowUnauthenticatedMessages:false};
            const mail=await pgp.readMessage({armoredMessage:message.text.trim(),config});
            const {data}=await pgp.decrypt({message:mail,passwords:[password],format:"utf8",config});
            if (active() && body.isConnected) view("Texto descifrado","Se borrará de esta vista al cerrar.","","",null,{output:data});
          },{error:"No se pudo descifrar. Comprueba la frase y el formato del mensaje."});
      } else {
        view("Resumen con Workers AI","Cloudflare procesará parte del texto de este correo. Puede contener información privada. Se excluyen adjuntos y HTML. No autorices contenido confidencial. Máximo tres resúmenes al día.","","Autorizar este resumen",
          async (_,active)=>{
            const data=await post("/api/messages/"+encodeURIComponent(message.id)+"/summary",{consent:true});
            if (active() && body.isConnected) view("Resumen generado","Puede contener errores. Verifica el mensaje original.","","",null,{output:data.summary});
          },{error:"Resumen no disponible. Revisa la cuota o si el texto es sensible, cifrado o muy breve."});
      }
    };
  }
  function draft(create,handler) {
    view(create ? "Autoguardar en este navegador" : "Abrir borrador cifrado",
      create ? "Usa una frase única que puedas recordar. Se guardarán destinatarios, asunto y texto cifrados con OpenPGP, sin adjuntos. La frase no se recupera. No uses la contraseña de Mail ni la frase del destinatario."
        : "Introduce la frase del borrador. Revisa los destinatarios y vuelve a adjuntar los archivos antes de enviar.",
      "Frase privada del borrador",create ? "Activar" : "Abrir",async (password,active)=>{
        await handler(password,active);
        if (active()) dialog.close();
      },{repeat:create,autocomplete:create ? "new-password" : "off",error:"No se pudo abrir el borrador. Revisa la frase y el buzón."});
  }
  return {manage,authenticate,seal,reading,draft,clear:()=>{reset();dialog.close();}};
};
