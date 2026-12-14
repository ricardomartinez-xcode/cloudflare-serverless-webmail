"use strict";

window.mailAttachments = (() => {
  function card({ id, name, size, blockedReason }, icon, formatBytes) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "attachment-link";
    const symbol = document.createElement("span");
    symbol.className = "attachment-icon";
    symbol.append(icon);
    const copy = document.createElement("span");
    copy.className = "attachment-copy";
    const title = document.createElement("bdi");
    title.className = "attachment-name";
    title.textContent = name.replace(/[\u202a-\u202e\u2066-\u2069\u200b-\u200f\ufeff]/gu, "�");
    const meta = document.createElement("span");
    meta.className = "attachment-meta";
    meta.setAttribute("role", "status");
    copy.append(title, meta);
    button.append(symbol, copy);

    function block(reason) {
      button.disabled = true;
      symbol.textContent = "⚠";
      meta.textContent = "Descarga bloqueada · " + reason;
    }
    if (blockedReason) {
      block(blockedReason);
      return button;
    }

    const archive = /\.(zip|rar|7z|tgz|tar|gz|bz2|xz)$/i.test(name);
    let warning = archive ? "Archivo comprimido sin inspección interna" : "Sin análisis antivirus";
    meta.textContent = (size ? formatBytes(size) + " · " : "") + "Descargar · " + warning;
    button.onclick = async () => {
      if (archive && !confirm("El contenido del archivo comprimido no se ha analizado. ¿Descargar?")) return;
      button.disabled = true;
      meta.textContent = "Comprobando el archivo…";
      try {
        const response = await fetch("/api/attachments/" + encodeURIComponent(id), {
          credentials: "same-origin", mode: "same-origin", redirect: "error", cache: "no-store"
        });
        if (response.status === 415) {
          const result = await response.json();
          block(result.error || "Formato no permitido.");
          return;
        }
        if (response.status !== 200 || response.headers.get("content-type") !== "application/octet-stream") {
          throw new Error();
        }
        if (!archive && response.headers.get("x-attachment-container") === "archive") {
          warning = "Contenedor comprimido sin inspección interna";
          if (!button.isConnected || !confirm("El archivo usa un formato comprimido. Su contenido interno no se ha analizado. ¿Descargar?")) {
            meta.textContent = "Descarga cancelada · " + warning;
            button.disabled = false;
            await response.body?.cancel();
            return;
          }
        }
        const blob = await response.blob();
        if (blob.size !== size || !button.isConnected) throw new Error();
        const url = URL.createObjectURL(blob);
        const link = document.createElement("a");
        link.href = url;
        link.download = name;
        try { link.click(); } finally { setTimeout(() => URL.revokeObjectURL(url), 30000); }
        meta.textContent = "Descargar de nuevo · " + warning;
      } catch {
        meta.textContent = "No se pudo descargar. Reintentar · " + warning;
      }
      button.disabled = false;
    };
    return button;
  }

  return {card};
})();
