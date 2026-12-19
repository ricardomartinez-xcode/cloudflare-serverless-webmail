"use strict";

// Only explicit UI actions can cross from this conversation into Mail.
window.mailAssistant = ({state,api,canWrite,mailbox,search,compose,organize}) => {
  const el = id => document.getElementById("assistant"+(id ? "-"+id : ""));
  const dialog=el(), log=el("log"), choices=el("choices"), input=el("input");
  let generation=0, context, next;
  const normalize = s => s.normalize("NFD").replace(/[\u0300-\u036f]/g,"").toLowerCase().replace(/[.!?¿]+$/,"").trim();
  const current = () => dialog.open && context && state.session===context.session &&
    mailbox()?.id===context.box && state.folder===context.folder && state.query===context.query &&
    (!context.mail || state.selectedMessage?.id===context.mail.id);
  function clear() {
    generation++;
    context=next=null;
    input.value="";
    log.replaceChildren();
    choices.replaceChildren();
    if (dialog.open) dialog.close();
  }
  function say(text, user=false) {
    const row=document.createElement("p");
    row.textContent=text;
    row.dir="auto";
    if (user) row.className="assistant-user";
    else row.className="assistant-answer";
    log.append(row);
    while (log.childElementCount>24) log.firstElementChild.remove();
    log.scrollTop=log.scrollHeight;
  }
  function reset() {
    generation++;
    choices.replaceChildren();
    next=null;
    input.placeholder="Pregunta sobre tus correos…";
  }
  function offer(label,run) {
    const version=generation;
    const button=document.createElement("button");
    button.type="button";
    button.textContent=label;
    button.onclick=()=>{
      if (!current()) return clear();
      if (generation!==version) return;
      reset();
      run();
    };
    choices.append(button);
  }
  function menu() {
    if (context.mail) {
      offer("Resumir",()=>analyze("summary"));
      if (state.session.summaries) offer("Extraer tareas",()=>analyze("tasks"));
      if (!context.mail.imported && canWrite()) offer("Responder",()=>respond());
    }
    if (context.mail && !context.mail.imported && canWrite() && state.session.summaries) offer("Sugerir respuesta",()=>analyze("reply"));
    if (canWrite()) offer("Redactar",()=>draft());
    offer("Buscar",()=>find());
    offer("Organizar",order);
  }
  function ask(question,handler) {
    say(question);
    next=handler;
    input.placeholder="Escribe tu respuesta";
    offer("Cancelar",()=>{say("Cancelado.");menu();});
    input.focus();
  }
  function find(term) {
    if (!term) return ask("¿Qué busco en esta carpeta? Puedes combinar de:, asunto:, con:adjuntos, es:no-leído y es:destacado.",find);
    clear();
    search(term);
  }
  function draft(to) {
    if (!canWrite()) return say("Este buzón es de solo lectura.");
    if (!to || !/^[^\s,;<>@]+@[^\s,;<>@]+\.[^\s,;<>@]+$/.test(to) || /\p{Cf}/u.test(to)) {
      return ask("¿A qué dirección escribo? Indica un solo correo.",draft);
    }
    function subject(value) {
      if (value.length>998) return ask("Acorta el asunto a 998 caracteres.",subject);
      ask("¿Qué quieres decirle?",text=>{
        say("Para "+to+"\nAsunto · "+value+"\n\n"+text+"\n\nRevisa el borrador y pulsa Enviar en el redactor.");
        offer("Revisar borrador",()=>{clear();compose({to,subject:value,text});});
        offer("Cambiar texto",()=>subject(value));
        offer("Descartar",menu);
      });
    }
    ask("¿Qué asunto tendrá el correo?",subject);
  }
  function respond(text="") {
    if (!context.mail || !canWrite()) return say("Abre un mensaje en un buzón con permiso de envío.");
    const mail=context.mail;
    if (mail.imported) return say("No se puede responder a una copia importada. Redacta un mensaje nuevo a una dirección verificada.");
    clear();
    compose({text},mail);
  }
  // Rank a bounded set of sentences from the current message. No network or storage.
  function extract(text) {
    const sentences=text.slice(0,12000).split(/(?<=[.!?])\s+|\n+/)
      .map(s=>s.trim()).filter(s=>s && !s.startsWith(">")).slice(0,80);
    const words=s=>new Set(s.toLowerCase().match(/\p{L}{5,}/gu)||[]);
    const counts=new Map();
    for (const s of sentences) for (const w of words(s)) counts.set(w,(counts.get(w)||0)+1);
    const lines=sentences.map((line,i)=>{
      const terms=words(line);
      const overlap=[...terms].reduce((n,w)=>n+Math.min(3,counts.get(w)-1),0);
      const priority=/\d|plazo|reuni[oó]n|entrega|confirmar|solicito|fecha/i.test(line);
      return {line,i,score:overlap/Math.sqrt(terms.size+1)+(priority?3:0)+(i===0?1:0)};
    });
    const preview=lines.sort((a,b)=>b.score-a.score).slice(0,3).sort((a,b)=>a.i-b.i)
      .map(({line})=>"• "+line.slice(0,220)+(line.length>220?"…":"")).join("\n");
    return preview || "Sin frases disponibles.";
  }
  function analyze(task, question="") {
    const mail=context.mail;
    if (!mail) return say("Abre el correo y elige Consultar al asistente.");
    if (!mail.text || /-----BEGIN PGP/i.test(mail.text)) return say("Necesito texto sin cifrar. No se enviará contenido a la IA.");
    if (task==="reply" && mail.imported) return respond();
    if (task==="reply" && !canWrite()) return say("Este buzón es de solo lectura.");
    if (task==="summary") {
      say("Resumen local · Frases del correo\n"+extract(mail.text));
    }
    if (!state.session.summaries || mail.isDeleted) {
      say("La IA no está disponible para este correo. Puedes seguir usando las acciones locales.");
      return menu();
    }
    say("¿Autorizas a Workers AI a procesar hasta 2 000 bytes del texto de este correo y, si aplica, tu pregunta? Puede contener datos privados. Sin HTML ni adjuntos. Máximo tres consultas diarias.");
    offer("Autorizar "+({summary:"resumen",reply:"borrador",tasks:"tareas",question:"consulta"})[task],async ()=>{
      const version=generation;
      say("Preparando respuesta…");
      try {
        const data=await api("/api/messages/"+encodeURIComponent(mail.id)+"/summary",{
          method:"POST",body:JSON.stringify({consent:true,task,...(task==="question"?{question}: {})})
        });
        if (version!==generation || !current()) return;
        say("Sugerencia de IA · Verifica el original\n"+data.summary);
        if (task==="reply") offer("Revisar respuesta",()=>respond(data.summary));
      } catch(error) {
        if (version!==generation || !current()) return;
        say(error.status===429?"Se alcanzó el límite diario.":"La IA no pudo procesar este mensaje.");
      }
      menu();
    });
    offer("Cancelar",menu);
  }
  function order() {
    const counts=new Map();
    for (const m of state.messages) counts.set(m.sender,(counts.get(m.sender)||0)+1);
    const top=[...counts].sort((a,b)=>b[1]-a[1]).slice(0,3);
    say(top.length ? "Remitentes frecuentes en los mensajes cargados\n"+top.map(([sender,n])=>n+" · "+sender).join("\n") : "Esta vista no tiene mensajes cargados.");
    for (const [sender] of top) offer("Buscar "+sender,()=>find(sender));
    if (!canWrite()) return;
    if (!context.ids.length) return say("Selecciona mensajes o abre uno para cambiar su estado.");
    say("Puedes cambiar el estado de "+context.ids.length+" mensaje(s).");
    for (const [key,label] of Object.entries(actions())) offer(label,()=>proposal(key));
  }
  function actions() {
    const list={read:"Marcar como leídos",unread:"Marcar como no leídos"};
    if (!["trash","spam"].includes(state.folder)) {
      const selection=state.messages.filter(m=>context.ids.includes(m.id));
      if (selection.some(m=>!m.isArchived)) list.archive="Archivar";
      if (selection.some(m=>m.isArchived)) list.unarchive="Desarchivar";
      if (selection.some(m=>!m.isStarred)) list.star="Destacar";
      if (selection.some(m=>m.isStarred)) list.unstar="Quitar estrella";
    }
    if (state.folder==="inbox") list.spam="Mover a spam";
    if (state.folder==="spam") list.notspam="Quitar de spam";
    if (state.folder==="trash") list.restore="Restaurar";
    return list;
  }
  function proposal(action) {
    const ids=context.ids;
    if (!canWrite() || !ids.length || !Object.hasOwn(actions(),action)) return say("Selecciona mensajes compatibles en un buzón con permiso de edición.");
    const selected=state.messages.filter(m=>ids.includes(m.id));
    if (selected.length!==ids.length) return say("La selección cambió. Actualiza la bandeja.");
    say(actions()[action]+" · "+ids.length+" · "+mailbox().address+"\n"+
      selected.slice(0,5).map(m=>"• "+m.subject.slice(0,90)).join("\n")+(ids.length>5?"\nY "+(ids.length-5)+" más.":""));
    offer("Confirmar cambio",()=>{
      if (!canWrite() || state.bulkBusy || state.loadingList || !ids.every(id=>state.messages.some(m=>m.id===id))) {
        return say("La lista cambió. Vuelve a seleccionar los mensajes.");
      }
      clear();
      organize(action,ids);
    });
    offer("Cancelar",menu);
  }
  function command(value) {
    const key=normalize(value);
    const match=value.match(/^(?:busca|buscar)\s+(.+)$/i);
    if (match) return find(match[1]);
    const address=value.match(/^(?:envía|envia|enviar|escribe|redacta)(?: un correo)? a (\S+)$/i);
    if (address) return draft(address[1]);
    if (/^(resumir|resume|resumen|resume este correo|resume el correo)$/.test(key)) return analyze("summary");
    if (/^(tareas|extraer tareas|pendientes)$/.test(key)) return analyze("tasks");
    if (/^(sugiere una respuesta|sugerir respuesta|redacta una respuesta)$/.test(key)) return analyze("reply");
    if (/^(responder|responde)$/.test(key)) return respond();
    if (/^(redactar|escribir|enviar|enviar correo|nuevo correo)$/.test(key)) return draft();
    if (/^(buscar|busca)$/.test(key)) return find();
    if (/^(organiza|organizar|organiza mi correo)$/.test(key)) return order();
    for (const [action,label] of Object.entries(actions())) if (key===normalize(label)) return proposal(action);
    if (context.mail && state.session.summaries && key.length>3) return analyze("question",value);
    say("Prueba «busca facturas», «envía a ana@ejemplo.com», «organizar» o, con un correo abierto, «resume» y «sugiere una respuesta».");
    menu();
  }
  el("form").onsubmit=event=>{
    event.preventDefault();
    if (!current()) return clear();
    const value=input.value.trim(), handler=next || command;
    if (!value) return;
    input.value="";
    reset();
    say(value,true);
    handler(value);
  };
  el("close").onclick=clear;
  el("new").onclick=()=>{if(!current())return clear();reset();log.replaceChildren();say("¿En qué puedo ayudarte?");menu();input.focus();};
  dialog.addEventListener("close",()=>{if(!dialog.open) clear();});
  function open(source) {
    if (!state.session || !mailbox()) return;
    clear();
    const mail=source===state.selectedMessage ? source : state.bulkIds.size ? null : state.selectedMessage;
    context={box:mailbox().id,session:state.session,folder:state.folder,query:state.query,mail,
      ids:mail ? [mail.id] : [...state.bulkIds]};
    el("mode").textContent=state.session.summaries?"IA bajo petición":"Modo local";
    dialog.showModal();
    el("context").textContent=mail ? "Correo actual · "+mail.subject : "Buzón · "+mailbox().address;
    say("¿En qué puedo ayudarte? Puedes resumir, buscar u organizar tus correos. La conversación se borra al cerrar.");
    menu();
    input.focus();
  }
  return {open,clear};
};
