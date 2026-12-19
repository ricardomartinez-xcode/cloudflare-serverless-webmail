"use strict";

window.mailReader = (() => {
  const policy = {
    ALLOWED_TAGS: ("div span p br hr em strong b i u s small sub sup blockquote pre code center " +
      "h1 h2 h3 h4 h5 h6 ul ol li table caption thead tbody tfoot tr th td img a label").split(" "),
    ALLOWED_ATTR: "alt title width height colspan rowspan align valign dir lang src href style".split(" "),
    ALLOW_DATA_ATTR: false,
    ALLOW_ARIA_ATTR: false,
    IN_PLACE: true
  };

  function destination(value) {
    if (!/^https:\/\//i.test(value) || /[\s\\\u0000-\u001f]/.test(value)) return null;
    try {
      const url = new URL(value);
      return url.username || url.password || url.port ? null : url;
    } catch { return null; }
  }

  const mismatchWarning = "El enlace muestra un dominio diferente al destino";

  function linkWarnings(url, text) {
    const warnings = [];
    const label = text.trim();
    const display = destination(label.replace(/^http:\/\//i, "https://")) ||
      (/^(?:[\p{L}\p{N}-]+\.)+[\p{L}]{2,}(?:[/?#]|$)/u.test(label) && destination("https://" + label));
    const host = url.hostname.replace(/\.$/, "");
    if (display && display.hostname.replace(/\.$/, "") !== host) {
      warnings.push(mismatchWarning);
    }
    if (/(^|\.)xn--/.test(host)) warnings.push("Dominio internacionalizado");
    if (/^(?:bit\.ly|t\.co|tinyurl\.com|is\.gd|t\.ly|cutt\.ly)$/.test(host)) warnings.push("Enlace acortado");
    if (/^(?:\d+\.){3}\d+$|^\[/.test(host)) warnings.push("Dirección IP en lugar de un dominio");
    return warnings;
  }

  function filterStyle(node, style) {
    const allowed = [];
    for (const key of ["color", "background-color", "text-align", "font-weight", "font-style", "vertical-align"]) {
      const value = style.getPropertyValue(key);
      if (/^(?:[a-z-]+|[1-9]00|#[a-f0-9]{3,8}|rgba?\([\d., %]+\))$/i.test(value)) {
        allowed.push(key + ":" + value);
      }
    }
    node.removeAttribute("style");
    if (allowed.length) node.setAttribute("style", allowed.join(";"));
  }

  function embeddedImages(message) {
    const byCid = new Map();
    const selected = new Map();
    const validId = /^[a-f0-9-]{36}$/i;
    let remaining = 1024 * 1024;
    for (const file of message.attachments || []) {
      const cid = file.contentId?.trim().replace(/^<(.+)>$/, "$1");
      if (cid) byCid.set(cid, byCid.has(cid) ? null : file);
    }

    function reserve(node, src) {
      let cid;
      try { cid = decodeURIComponent(src.slice(4)); } catch { return false; }
      const file = byCid.get(cid);
      if (!file || !validId.test(message.id) || !validId.test(file.id) ||
          file.disposition !== "inline" || !/^image\/(png|jpeg|gif|webp)$/.test(file.mimeType) ||
          !Number.isSafeInteger(file.byteSize) || file.byteSize <= 0 ||
          file.byteSize > Math.min(remaining, 512 * 1024)) return false;
      if (!selected.has(file)) {
        if (selected.size >= 4) return false;
        selected.set(file, []);
      }
      // Charge repeated occurrences too, since each copy expands the serialized document.
      remaining -= file.byteSize;
      selected.get(file).push(node);
      return true;
    }

    async function load() {
      let failed = 0;
      await Promise.all(Array.from(selected, async ([file, nodes]) => {
        try {
          const response = await fetch("/api/messages/" + message.id + "/inline/" + file.id, {
            mode: "same-origin", credentials: "same-origin", redirect: "error",
            cache: "no-store", signal: AbortSignal.timeout(8000)
          });
          if (!response.ok || response.headers.get("x-raster-type") !== file.mimeType) throw new Error();
          const blob = await response.blob();
          if (blob.size !== file.byteSize) throw new Error();
          const data = await new Promise((resolve, reject) => {
            const reader = new FileReader();
            reader.onload = () => resolve(reader.result);
            reader.onerror = reject;
            reader.readAsDataURL(blob.slice(0, blob.size, file.mimeType));
          });
          for (const node of nodes) node.setAttribute("src", data);
        } catch {
          failed += nodes.length;
          for (const node of nodes) node.replaceWith(node.alt || "[Imagen no disponible]");
        }
      }));
      return failed;
    }
    return { reserve, load, get count() { return selected.size; } };
  }

  function prepare(html, message) {
    if (!window.DOMPurify?.isSupported) throw new Error("Sanitizer unavailable");
    // Keep all untrusted nodes in an inert template document, including during parsing.
    const template = document.createElement("template");
    template.innerHTML = html;
    const root = template.content.ownerDocument.createElement("div");
    root.append(template.content);
    const forms = Boolean(root.querySelector("form,input,textarea,select"));
    for (const field of root.querySelectorAll("input,textarea,select,button")) {
      field.replaceWith(" [Control desactivado] ");
    }
    // Inline declarations may be ignored under the parent CSP. Inspect them
    // on a detached element before removing hidden attributes and wrappers.
    const invisible = new WeakSet();
    const parser = root.ownerDocument.createElement("span").style;
    for (const node of root.querySelectorAll("*")) {
      parser.cssText = node.getAttribute("style") || "";
      if (invisible.has(node.parentNode) || node.hasAttribute("hidden") ||
          parser.display === "none" || parser.visibility === "hidden" || parser.opacity === "0" ||
          ["width", "height"].some(key =>
            [node.getAttribute(key), parser[key]].some(v => v && parseFloat(v) <= 2))) {
        invisible.add(node);
      }
      if (node.hasAttribute("style")) filterStyle(node, parser);
    }
    DOMPurify.sanitize(root, policy);
    const links = [];
    const warnings = [];
    const htmlText = root.textContent.slice(0, 32000);
    const remote = [];
    const embedded = embeddedImages(message);
    let blocked = 0;
    for (const node of root.querySelectorAll("*")) {
      const src = node.getAttribute("src") || "";
      const href = node.getAttribute("href") || "";
      node.removeAttribute("src");
      node.removeAttribute("href");
      if (node.localName === "a") {
        const url = destination(href);
        if (url && links.length < 100) {
          warnings.push(linkWarnings(url, node.textContent));
          links.push(url);
          node.append(" [" + links.length + "]");
        } else if (href) blocked++;
      }
      if (node.localName !== "img") continue;
      const url = destination(src);
      if (/^data:image\/(?:png|jpeg|gif|webp);base64,[a-z0-9+/]+=*$/i.test(src)) {
        node.setAttribute("src", src);
      } else if (/^cid:/i.test(src) && embedded.reserve(node, src)) {
        continue;
      } else if (url && /^(?:[a-z0-9-]+\.)+[a-z][a-z0-9-]*$/i.test(url.hostname) &&
          !invisible.has(node) && remote.length < 40 &&
          !/(?:openpixel|track(?:ing)?[./_-]|pixel[./_-]|\/open[./?]|list-manage\.com\/track)/i.test(url.href)) {
        remote.push([node, url]);
      } else {
        node.replaceWith(node.alt || "[Imagen bloqueada]");
        blocked++;
      }
    }
    const hosts = [...new Set(remote.map(([, url]) => url.hostname))];
    const proxied=new WeakSet();
    function documentFor(approved) {
      // Derive CSP sources only from the validated hosts in this message.
      const allowed = hosts.filter(host => approved && approved.has(host));
      for (const [node, url] of remote) {
        if (!proxied.has(node) && allowed.includes(url.hostname)) node.setAttribute("src", url.href);
      }
      const markup = root.innerHTML;
      for (const [node] of remote) if(!proxied.has(node)) node.removeAttribute("src");
      return '<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="' +
        "default-src 'none'; img-src data:" + allowed.map(host => " https://" + host).join("") +
        "; script-src 'none'; object-src 'none'; style-src 'unsafe-inline'; form-action 'none'; base-uri 'none'; connect-src 'none'" +
        '"><meta name="referrer" content="no-referrer"><meta name="viewport" content="width=device-width, initial-scale=1"><style>html{color-scheme:light}body{margin:16px;font:15px/1.65 Arial,sans-serif;color:#202938;overflow-wrap:anywhere}img{max-width:100%;height:auto}table{max-width:100%}pre{white-space:pre-wrap}blockquote{margin-inline:12px}</style><body>' + markup;
    }
    async function loadProxy(approved,requestImage){
      let failed=0,remaining=4*1024*1024,attempts=0;
      for(const [node,url] of remote){
        if(!approved.has(url.hostname))continue;
        try{
          if(attempts++>=8||remaining<=0)throw Error();
          const response=await requestImage(url.href);
          if(!response.ok||response.headers.get("x-raster-type")!=="image/png")throw Error();
          const blob=await response.blob();
          if(!blob.size||blob.size>Math.min(remaining,2*1024*1024))throw Error();
          remaining-=blob.size;
          const data=await new Promise((resolve,reject)=>{
            const reader=new FileReader();
            reader.onload=()=>resolve(reader.result);
            reader.onerror=reject;
            reader.readAsDataURL(blob.slice(0,blob.size,"image/png"));
          });
          node.setAttribute("src",data);
          proxied.add(node);
        }catch{node.replaceWith(node.alt||"[Imagen no disponible]");failed++;}
      }
      return failed;
    }
    return { links, forms, warnings, htmlText, blocked, embedded, hosts, images: remote.length, documentFor,loadProxy };
  }

  // Heuristic points, not a probability or an authentication verdict.
  function assess(message, reader = {}) {
    let score = 0;
    const reasons = [];
    function add(points, reason) {
      score += points;
      reasons.push(reason);
    }
    const domain = address => address?.split("@").pop()?.toLowerCase();
    if (message.replyTo && message.sender && domain(message.sender) !== domain(message.replyTo)) {
      add(25, "La respuesta va a otro dominio");
    } else if (message.replyTo && message.sender && message.replyTo !== message.sender) {
      add(10, "La respuesta va a otra dirección del mismo dominio");
    }
    const content = [(message.subject || "").slice(0, 1000), (message.text || "").slice(0, 32000),
      reader.htmlText || ""].join(" ").normalize("NFKC").replace(/[\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff]/g, "");
    if (/urgente?|inmediatamente|últim[oa] aviso|immediately/i.test(content)) add(10, "Lenguaje urgente");
    if (/contraseña|password|credenciales|código de acceso/i.test(content)) add(20, "Menciona credenciales");
    if (/transferencia|wire transfer|realiza el pago/i.test(content)) add(15, "Menciona pagos");
    if (reader.forms) add(20, "Incluye controles de formulario");
    // Count each distinct signal once, even when a newsletter repeats a link.
    for (const reason of new Set((reader.warnings || []).flat())) {
      add(reason === mismatchWarning ? 45 : 20, reason);
    }
    if (message.attachments?.some(file => /\.(exe|scr|js|vbs|cmd|bat|msi|docm|xlsm|lnk|ps1)$/i.test(file.filename?.trim()))) {
      add(40, "Extensión ejecutable o con posibles macros");
    }
    const level = score >= 60 ? "Posible phishing" : score >= 25 ? "Sospechoso" : "Remitente no verificado";
    return {score: Math.min(score, 100), level, reasons};
  }

  function warning(body, message, reader) {
    if (message.direction !== "inbound") return;
    const risk = assess(message, reader);
    const note = document.createElement("details");
    note.className = "reader-risk";
    const summary = document.createElement("summary");
    summary.textContent = risk.score >= 25 ? risk.level : "Identidad no confirmada";
    const detail = document.createElement("p");
    detail.textContent = ["Indicadores de riesgo: " + risk.score + "/100", ...risk.reasons, "La puntuación no confirma la identidad."].join(" · ");
    note.append(summary, detail);
    body.prepend(note);
  }

  // Offer a separate destination only for a public root URL with an
  // exclusively advertising query. Never rewrite the original URL.
  function withoutCampaign(url) {
    if (url.pathname !== "/" || url.hash || !url.search) return null;
    const parameters = [...url.searchParams.keys()];
    if (!parameters.length || !parameters.every(key =>
      /^(utm_(source|medium|campaign|term|content|id)|gclid|fbclid)$/i.test(key))) return null;
    return url.origin + "/";
  }

  function mount(body, frame, html, message = {}, profile = "balanced", requestImage = null) {
    const reader = prepare(html, message);
    frame.setAttribute("sandbox", "");
    const controls = document.createElement("div");
    controls.className = "reader-controls";
    if (reader.forms) controls.append("Formulario desactivado. No introduzcas datos personales. ");
    if (reader.blocked) controls.append("Elementos bloqueados: " + reader.blocked + ". ");
    const approved = new Set(reader.hosts);
    let externalButton;
    let loadingEmbedded = reader.embedded.count > 0;
    if (reader.images) {
      const button = document.createElement("button");
      externalButton = button;
      button.type = "button";
      button.className = "secondary-button";
      const selector = document.createElement("details");
      const summary = document.createElement("summary");
      summary.textContent = "Elegir dominios de imágenes (" + approved.size + ")";
      selector.append(summary);
      if (approved.size > 1) {
        for (const host of reader.hosts) {
          const label = document.createElement("label");
          const box = document.createElement("input");
          box.type = "checkbox";
          box.checked = true;
          box.onchange = () => {
            if (box.checked) approved.add(host);
            else approved.delete(host);
            button.disabled = !approved.size || loadingEmbedded;
          };
          label.append(box, " " + host);
          selector.append(label);
        }
        controls.append(selector);
      } else if (approved.size === 1) {
        // Show the exact hostname without fetching any remote content.
        const domain = document.createElement("span");
        domain.textContent = "Dominio de imágenes: " + [...approved][0] + ". ";
        controls.append(domain);
      }
      button.textContent = requestImage ? "Cargar imágenes mediante proxy ("+reader.images+")" : "Cargar imágenes externas (" + reader.images + ")";
      button.onclick = async () => {
        if (!approved.size || loadingEmbedded) return;
        if(requestImage){
          if(!confirm("El proxy evita una conexión directa de tu dispositivo, pero la URL puede identificar la apertura del mensaje. " +
            "Dominios elegidos para esta vista (" + approved.size + ")\n" + [...approved].join("\n") + "\n¿Continuar?"))return;
          button.disabled=true;
          selector.remove();
          const failures=await reader.loadProxy(approved,requestImage);
          frame.srcdoc=reader.documentFor(false);
          button.replaceWith(failures?"Imágenes no disponibles mediante proxy: "+failures+".":"Imágenes cargadas mediante proxy.");
          return;
        }
        if (!confirm("La carga directa puede revelar tu IP y confirmar que abriste este correo. " +
          "Dominios elegidos para esta vista (" + approved.size + ")\n" + [...approved].join("\n") +
          "\n¿Continuar?")) return;
        frame.srcdoc = reader.documentFor(approved);
        selector.remove();
        button.replaceWith("Dominios autorizados para esta vista (" + approved.size + ").");
      };
      const privacy = document.createElement("strong");
      privacy.className = "image-privacy-label";
      privacy.textContent = "Imágenes externas protegidas";
      controls.prepend(privacy);
      controls.append(button);
    }
    let started = false;
    reader.setVisible = visible => {
      frame.hidden = !visible;
      controls.hidden = !visible;
      if (!visible || started) return;
      started = true;
      frame.srcdoc = reader.documentFor(false);
      if (!reader.embedded.count) return;
      const status = document.createElement("span");
      status.setAttribute("role", "status");
      status.textContent = "Cargando imágenes adjuntas…";
      controls.prepend(status);
      // Finish the local render first so a later refresh never repeats an external request.
      if (externalButton) externalButton.disabled = true;
      reader.embedded.load().then(failed => {
        frame.srcdoc = reader.documentFor(false);
        status.textContent = failed ? "Imágenes adjuntas no disponibles: " + failed + ". " : "";
        loadingEmbedded = false;
        if (externalButton) externalButton.disabled = !approved.size;
      });
    };
    reader.setVisible(profile !== "maximum");
    if (reader.links.length) {
      const list = document.createElement("details");
      const summary = document.createElement("summary");
      summary.textContent = "Revisar enlaces (" + reader.links.length + ")";
      list.append(summary);
      reader.links.forEach((url, i) => {
        const link = document.createElement("button");
        link.type = "button";
        link.className = "secondary-button";
        const issues = reader.warnings[i].join(" · ");
        const caution = issues ? "Atención: " + issues + "\n" : "";
        link.textContent = "[" + (i + 1) + "] " + url.hostname + (issues ? " · " + issues : "");
        link.onclick = () => {
          if (confirm(caution + "Destino externo: " + url.hostname + "\nPuede redirigirte a otro sitio. ¿Abrir?")) window.open(url.href, "_blank", "noopener,noreferrer");
        };
        list.append(link);
        const cleaned = profile === "compatibility" ? null : withoutCampaign(url);
        if (cleaned) {
          const alternative = document.createElement("button");
          alternative.type = "button";
          alternative.className = "secondary-button";
          alternative.textContent = "Abrir sin parámetros publicitarios";
          alternative.onclick = () => {
            if (confirm(caution + "Se abrirá " + cleaned + " sin parámetros. ¿Continuar?")) {
              window.open(cleaned, "_blank", "noopener,noreferrer");
            }
          };
          list.append(alternative);
        }
        list.append(document.createElement("br"));
      });
      controls.append(list);
    }
    body.append(controls);
    return reader;
  }
  return { mount, warning, assess };
})();
