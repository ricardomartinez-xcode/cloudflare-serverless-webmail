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

  function prepare(html) {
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
    let mismatch = false;
    const remote = [];
    let blocked = 0;
    for (const node of root.querySelectorAll("*")) {
      const src = node.getAttribute("src") || "";
      const href = node.getAttribute("href") || "";
      node.removeAttribute("src");
      node.removeAttribute("href");
      if (node.localName === "a") {
        const url = destination(href);
        if (url && links.length < 100) {
          const label = destination(node.textContent.trim());
          if (label && label.hostname !== url.hostname) mismatch = true;
          links.push(url);
          node.append(" [" + links.length + "]");
        } else if (href) blocked++;
      }
      if (node.localName !== "img") continue;
      const url = destination(src);
      if (/^data:image\/(?:png|jpeg|gif|webp);base64,[a-z0-9+/]+=*$/i.test(src)) {
        node.setAttribute("src", src);
      } else if (url && !invisible.has(node) && remote.length < 40 &&
          !/(?:openpixel|track(?:ing)?[./_-]|pixel[./_-]|\/open[./?]|list-manage\.com\/track)/i.test(url.href)) {
        remote.push([node, url.href]);
      } else {
        node.replaceWith(node.alt || "[Imagen bloqueada]");
        blocked++;
      }
    }
    function documentFor(permitImages) {
      if (permitImages) for (const [node, url] of remote) node.setAttribute("src", url);
      const markup = root.innerHTML;
      for (const [node] of remote) node.removeAttribute("src");
      return '<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="' +
        "default-src 'none'; img-src data:" + (permitImages ? " https:" : "") +
        "; script-src 'none'; object-src 'none'; style-src 'unsafe-inline'; form-action 'none'; base-uri 'none'; connect-src 'none'" +
        '"><meta name="referrer" content="no-referrer"><body>' + markup;
    }
    return { links, forms, mismatch, blocked, images: remote.length, documentFor };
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
    }
    const content = (message.subject || "") + " " + (message.text || "").slice(0, 32000);
    if (/urgente?|inmediatamente|últim[oa] aviso|immediately/i.test(content)) add(10, "Lenguaje urgente");
    if (/contraseña|password|credenciales|código de acceso/i.test(content)) add(20, "Menciona credenciales");
    if (/transferencia|wire transfer|realiza el pago/i.test(content)) add(15, "Menciona pagos");
    if (reader.forms) add(20, "Incluye controles de formulario");
    if (reader.mismatch) add(45, "El enlace muestra un dominio diferente al destino");
    if (reader.links?.some(url => /(^|\.)xn--|^(bit\.ly|t\.co|tinyurl\.com)$/.test(url.hostname))) {
      add(20, "Dominio internacionalizado o enlace corto");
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
    const note = document.createElement("p");
    note.className = "reader-risk";
    note.textContent = [risk.level + " (" + risk.score + "/100)", ...risk.reasons,
      "La puntuación no confirma la identidad."].join(" · ");
    body.prepend(note);
  }

  function mount(body, frame, html) {
    const reader = prepare(html);
    frame.setAttribute("sandbox", "");
    frame.srcdoc = reader.documentFor(false);
    const controls = document.createElement("div");
    controls.className = "reader-controls";
    if (reader.forms) controls.append("Formulario desactivado. No introduzcas datos personales. ");
    if (reader.blocked) controls.append("Elementos bloqueados: " + reader.blocked + ". ");
    if (reader.images) {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "secondary-button";
      button.textContent = "Cargar imágenes externas (" + reader.images + ")";
      button.onclick = () => {
        if (!confirm("La carga directa puede revelar tu IP y confirmar que abriste este correo. ¿Continuar solo para este mensaje?")) return;
        frame.srcdoc = reader.documentFor(true);
        button.replaceWith("Imágenes externas autorizadas para esta vista.");
      };
      controls.append(button);
    }
    if (reader.links.length) {
      const list = document.createElement("details");
      const summary = document.createElement("summary");
      summary.textContent = "Revisar enlaces (" + reader.links.length + ")";
      list.append(summary);
      reader.links.forEach((url, i) => {
        const link = document.createElement("button");
        link.type = "button";
        link.className = "secondary-button";
        link.textContent = "[" + (i + 1) + "] " + url.hostname;
        link.onclick = () => {
          if (confirm("Destino externo: " + url.hostname + "\nPuede redirigirte a otro sitio. ¿Abrir?")) window.open(url.href, "_blank", "noopener,noreferrer");
        };
        list.append(link, document.createElement("br"));
      });
      controls.append(list);
    }
    body.append(controls);
    return reader;
  }
  return { mount, warning, assess };
})();
