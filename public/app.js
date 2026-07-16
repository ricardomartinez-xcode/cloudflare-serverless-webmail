(function () {
  "use strict";

  const LIMIT = 30;
  const MAX_FILES = 10;
  const MAX_ATTACHMENT_BYTES = 3 * 1024 * 1024;
  const folders = {
    inbox: { label: "Recibidos", emptyTitle: "Tu bandeja está al día", emptyText: "Los mensajes nuevos aparecerán aquí." },
    sent: { label: "Enviados", emptyTitle: "Todavía no hay enviados", emptyText: "Los correos que envíes aparecerán aquí." },
    trash: { label: "Papelera", emptyTitle: "La papelera está vacía", emptyText: "Los mensajes eliminados aparecerán aquí." }
  };

  const byId = (id) => document.getElementById(id);
  const tabletQuery = window.matchMedia("(max-width: 860px)");
  const mobileQuery = window.matchMedia("(max-width: 680px)");
  const elements = {
    shell: byId("app-shell"),
    sidebar: byId("sidebar"),
    navBackdrop: byId("nav-backdrop"),
    menuButton: byId("menu-button"),
    sidebarClose: byId("sidebar-close"),
    folderTitle: byId("folder-title"),
    messageColumn: byId("message-column"),
    folderSummary: byId("folder-summary"),
    search: byId("message-search"),
    refresh: byId("refresh-button"),
    list: byId("message-list"),
    listStatus: byId("list-status"),
    pagination: byId("pagination"),
    loadMore: byId("load-more-button"),
    reader: byId("message-reader"),
    readerContent: byId("reader-content"),
    readerBack: byId("reader-back"),
    composeButton: byId("compose-button"),
    placeholderCompose: byId("placeholder-compose"),
    dialog: byId("composer-dialog"),
    form: byId("composer-form"),
    composerClose: byId("composer-close"),
    discard: byId("discard-button"),
    to: byId("compose-to"),
    cc: byId("compose-cc"),
    bcc: byId("compose-bcc"),
    subject: byId("compose-subject"),
    text: byId("compose-text"),
    attachments: byId("compose-attachments"),
    selectedFiles: byId("selected-files"),
    ccToggle: byId("cc-toggle"),
    optionalRecipients: byId("optional-recipients"),
    composeError: byId("compose-error"),
    sendButton: byId("send-button"),
    buttonLabel: document.querySelector(".button-label"),
    buttonProgress: document.querySelector(".button-progress"),
    accountName: byId("account-name"),
    accountEmail: byId("account-email"),
    presence: byId("presence-dot"),
    offlineBanner: byId("offline-banner"),
    toastRegion: byId("toast-region")
  };

  const state = {
    session: null,
    folder: "inbox",
    query: "",
    messages: [],
    resultTotal: null,
    selectedId: null,
    selectedMessage: null,
    nextCursor: null,
    counts: { inbox: null, sent: null, trash: null },
    listController: null,
    readerController: null,
    searchTimer: null,
    composeFiles: [],
    composeRequestId: null,
    returnFocus: null,
    loadingList: false,
    loadingMore: false,
    navReturnFocus: null
  };

  class ApiError extends Error {
    constructor(message, status, details) {
      super(message);
      this.name = "ApiError";
      this.status = status;
      this.details = details;
    }
  }

  function createElement(tag, className, text) {
    const element = document.createElement(tag);
    if (className) element.className = className;
    if (text !== undefined && text !== null) element.textContent = String(text);
    return element;
  }

  function createIcon(name, className) {
    const icon = createElement("img", className || "ui-icon");
    icon.src = `/icons/${name}.svg`;
    icon.alt = "";
    icon.setAttribute("aria-hidden", "true");
    return icon;
  }

  function append(parent, ...children) {
    for (const child of children) {
      if (child) parent.append(child);
    }
    return parent;
  }

  function parseJsonList(value) {
    if (Array.isArray(value)) return value.map(String).filter(Boolean);
    if (!value) return [];
    if (typeof value === "string") {
      const trimmed = value.trim();
      if (!trimmed) return [];
      if (trimmed.startsWith("[")) {
        try {
          const parsed = JSON.parse(trimmed);
          if (Array.isArray(parsed)) return parsed.map(String).filter(Boolean);
        } catch (_error) {
          // A plain address string is handled below.
        }
      }
      return trimmed.split(",").map((part) => part.trim()).filter(Boolean);
    }
    return [];
  }

  function normalizeMessage(raw) {
    const message = raw || {};
    const body = message.body && typeof message.body === "object" ? message.body : {};
    return {
      id: String(message.id || message.messageId || ""),
      direction: message.direction === "outbound" ? "outbound" : "inbound",
      sender: String(message.sender || message.from || "Remitente desconocido"),
      to: parseJsonList(message.to || message.recipients || message.to_json),
      cc: parseJsonList(message.cc || message.cc_json),
      bcc: parseJsonList(message.bcc || message.bcc_json),
      replyTo: String(message.replyTo || message.reply_to || ""),
      subject: String(message.subject || "(Sin asunto)"),
      snippet: String(message.snippet || message.preview || ""),
      text: String(message.text || message.textBody || message.text_body || body.text || ""),
      receivedAt: String(message.receivedAt || message.received_at || message.createdAt || ""),
      isRead: Boolean(message.isRead ?? message.is_read),
      isDeleted: Boolean(message.isDeleted ?? message.is_deleted),
      deliveryStatus: String(message.deliveryStatus || message.delivery_status || ""),
      deliveryError: String(message.deliveryError || message.delivery_error || ""),
      hasHtml: Boolean(message.hasHtml ?? message.has_html ?? message.hasHtmlAlternative),
      attachments: Array.isArray(message.attachments) ? message.attachments : []
    };
  }

  function friendlyError(error, fallback) {
    if (!navigator.onLine) return "No hay conexión. Revisa tu red e inténtalo de nuevo.";
    if (error instanceof ApiError) {
      const code = error.details && typeof error.details === "object" ? error.details.code : null;
      if (code === "delivery_outcome_unknown") {
        return "El proveedor no confirmó el resultado final. Reenviar podría crear un duplicado; comprueba la carpeta Enviados antes de crear otro mensaje.";
      }
      if (error.status === 401) return "Tu sesión expiró. Vuelve a autenticarte con Cloudflare Access.";
      if (error.status === 403) return "No tienes permiso para realizar esta acción.";
      if (error.status === 413) return "El mensaje o sus adjuntos superan el tamaño permitido.";
      if (error.status === 429) return "Se alcanzó el límite temporal de envíos. Espera un momento.";
      if (error.status >= 500) return "El servicio no está disponible por el momento. Inténtalo de nuevo.";
      return error.message || fallback;
    }
    return fallback;
  }

  async function apiFetch(path, options) {
    const config = options ? { ...options } : {};
    const headers = new Headers(config.headers || {});
    headers.set("accept", "application/json");
    if (config.body && typeof config.body === "string" && !headers.has("content-type")) {
      headers.set("content-type", "application/json; charset=utf-8");
    }
    config.headers = headers;
    config.credentials = "same-origin";
    config.mode = "same-origin";
    config.referrerPolicy = "same-origin";

    const response = await fetch(path, config);
    const contentType = response.headers.get("content-type") || "";
    let payload = null;
    if (response.status !== 204) {
      payload = contentType.includes("application/json")
        ? await response.json().catch(() => null)
        : await response.text().catch(() => "");
    }
    if (!response.ok) {
      const message = payload && typeof payload === "object"
        ? payload.error || payload.message
        : payload;
      throw new ApiError(String(message || `Solicitud fallida (${response.status})`), response.status, payload);
    }
    return payload;
  }

  function formatShortDate(value) {
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return "";
    const now = new Date();
    const sameDay = date.toDateString() === now.toDateString();
    if (sameDay) return new Intl.DateTimeFormat("es-MX", { hour: "2-digit", minute: "2-digit" }).format(date);
    if (date.getFullYear() === now.getFullYear()) {
      return new Intl.DateTimeFormat("es-MX", { day: "numeric", month: "short" }).format(date);
    }
    return new Intl.DateTimeFormat("es-MX", { day: "numeric", month: "short", year: "2-digit" }).format(date);
  }

  function formatFullDate(value) {
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return "Fecha desconocida";
    return new Intl.DateTimeFormat("es-MX", {
      dateStyle: "long",
      timeStyle: "short"
    }).format(date);
  }

  function formatBytes(value) {
    const bytes = Number(value) || 0;
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(bytes < 10240 ? 1 : 0)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  }

  function displayName(address) {
    const value = String(address || "").trim();
    const bracketIndex = value.indexOf("<");
    if (bracketIndex > 0) return value.slice(0, bracketIndex).replace(/^['\"]|['\"]$/g, "").trim();
    return value || "Remitente desconocido";
  }

  function senderLabel(message) {
    if (message.direction === "outbound") {
      return message.to.length ? `Para: ${displayName(message.to[0])}` : "Enviado";
    }
    return displayName(message.sender);
  }

  function uniqueId() {
    if (crypto && typeof crypto.randomUUID === "function") return crypto.randomUUID();
    const bytes = crypto.getRandomValues(new Uint8Array(16));
    bytes[6] = (bytes[6] & 0x0f) | 0x40;
    bytes[8] = (bytes[8] & 0x3f) | 0x80;
    const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0"));
    return `${hex.slice(0, 4).join("")}-${hex.slice(4, 6).join("")}-${hex.slice(6, 8).join("")}-${hex.slice(8, 10).join("")}-${hex.slice(10).join("")}`;
  }

  function syncResponsivePanels() {
    const view = elements.shell.dataset.mobileView || "list";
    const compact = tabletQuery.matches;
    const mobile = mobileQuery.matches;
    const navigationOpen = compact && view === "nav";
    elements.sidebar.inert = compact && !navigationOpen;
    elements.messageColumn.inert = navigationOpen || (mobile && view !== "list");
    elements.reader.inert = navigationOpen || (mobile && view !== "reader");
    elements.menuButton.setAttribute("aria-expanded", String(navigationOpen));
    elements.navBackdrop.hidden = !navigationOpen;
  }

  function setMobileView(view) {
    elements.shell.dataset.mobileView = view;
    elements.shell.dataset.tabletReader = String(view === "reader");
    syncResponsivePanels();
  }

  function openNavigation() {
    state.navReturnFocus = document.activeElement instanceof HTMLElement
      ? document.activeElement
      : elements.menuButton;
    setMobileView("nav");
    requestAnimationFrame(() => elements.sidebarClose.focus());
  }

  function closeNavigation(restoreFocus) {
    setMobileView("list");
    const target = state.navReturnFocus;
    state.navReturnFocus = null;
    if (restoreFocus !== false) {
      requestAnimationFrame(() => {
        if (target && target.isConnected) target.focus();
        else elements.menuButton.focus();
      });
    }
  }

  function updateConnectionStatus() {
    const online = navigator.onLine;
    elements.offlineBanner.hidden = online;
    elements.presence.classList.toggle("is-online", online && Boolean(state.session));
    elements.refresh.disabled = !online;
    elements.sendButton.disabled = !online || elements.form.getAttribute("aria-busy") === "true";
    if (online && state.session) elements.accountName.textContent = "En línea";
    else if (state.session) elements.accountName.textContent = "Sin conexión";
  }

  function updateFolderControls() {
    document.querySelectorAll("[data-folder]").forEach((button) => {
      const active = button.dataset.folder === state.folder;
      button.classList.toggle("is-active", active);
      if (active) button.setAttribute("aria-current", "page");
      else button.removeAttribute("aria-current");
    });
    elements.folderTitle.textContent = folders[state.folder].label;
    elements.search.placeholder = state.folder === "trash"
      ? "Buscar en la papelera"
      : "Buscar remitente, asunto o contenido";
    updateFolderSummary();
  }

  function updateFolderSummary() {
    const count = state.counts[state.folder];
    const loaded = state.messages.length;
    const amount = state.query
      ? (Number.isFinite(state.resultTotal) ? state.resultTotal : loaded)
      : (Number.isFinite(count) ? count : loaded);
    let summary = `${amount} ${amount === 1 ? "mensaje" : "mensajes"}`;
    if (state.query) summary += ` · resultados para “${state.query}”`;
    elements.folderSummary.textContent = summary;
  }

  function renderCounts() {
    for (const folder of Object.keys(folders)) {
      const count = state.counts[folder];
      byId(`count-${folder}`).textContent = Number.isFinite(count) ? String(count) : "—";
    }
  }

  function readCounts(payload) {
    const counts = payload && (payload.counts || payload.folderCounts || payload.folder_counts);
    if (!counts || typeof counts !== "object") return false;
    for (const folder of Object.keys(folders)) {
      const value = Number(counts[folder]);
      if (Number.isFinite(value)) state.counts[folder] = value;
    }
    renderCounts();
    return true;
  }

  function renderLoadingList() {
    elements.list.replaceChildren();
    const item = createElement("li", "message-list-state");
    const skeleton = createElement("div", "skeleton-list");
    skeleton.setAttribute("aria-hidden", "true");
    for (let index = 0; index < 5; index += 1) {
      const card = createElement("div", "skeleton-card");
      append(card,
        createElement("div", "skeleton-line"),
        createElement("div", "skeleton-line"),
        createElement("div", "skeleton-line")
      );
      skeleton.append(card);
    }
    item.append(skeleton);
    elements.list.append(item);
    elements.list.setAttribute("aria-busy", "true");
    elements.listStatus.textContent = "Cargando mensajes…";
  }

  function renderState(title, text, isError) {
    elements.list.replaceChildren();
    const item = createElement("li", "message-list-state");
    const section = createElement("section", isError ? "error-state" : "empty-state");
    const symbol = createElement("div", "state-symbol");
    symbol.append(createIcon(isError ? "circle-alert" : "circle-check"));
    symbol.setAttribute("aria-hidden", "true");
    const heading = createElement("h2", null, title);
    const copy = createElement("p", null, text);
    append(section, symbol, heading, copy);
    if (isError) {
      const retry = createElement("button", "secondary-button", "Reintentar");
      retry.type = "button";
      retry.addEventListener("click", () => loadMessages());
      section.append(retry);
    } else if (state.folder !== "trash") {
      const compose = createElement("button", "secondary-button", "Redactar correo");
      compose.type = "button";
      compose.addEventListener("click", () => openComposer());
      section.append(compose);
    }
    item.append(section);
    elements.list.append(item);
  }

  function createDeliveryPill(status) {
    if (!status || status === "accepted" || status === "received") return null;
    const failed = status === "failed";
    const unknown = status === "unknown";
    const pill = createElement(
      "span",
      `delivery-pill${failed || unknown ? " is-failed" : ""}`,
      failed ? "No enviado" : unknown ? "Estado incierto" : "En proceso"
    );
    return pill;
  }

  function messageCardLabel(message) {
    const unread = message.isRead ? "" : "No leído. ";
    const date = formatFullDate(message.receivedAt);
    return `${unread}${senderLabel(message)}. ${message.subject}. ${date}`;
  }

  function updateMessageCardAccessibility(card, message, selected) {
    card.setAttribute("aria-label", messageCardLabel(message));
    if (selected) card.setAttribute("aria-current", "true");
    else card.removeAttribute("aria-current");
  }

  function createMessageCard(message) {
    const item = createElement("li", "message-list-item");
    const card = createElement("button", "message-card");
    card.type = "button";
    card.id = `message-${message.id}`;
    card.dataset.messageId = message.id;
    card.classList.toggle("is-unread", !message.isRead);
    card.classList.toggle("is-selected", message.id === state.selectedId);
    updateMessageCardAccessibility(card, message, message.id === state.selectedId);

    const sender = createElement("span", "message-sender", senderLabel(message));
    const date = createElement("time", "message-date", formatShortDate(message.receivedAt));
    date.dateTime = message.receivedAt;
    const subject = createElement("span", "message-subject", message.subject);
    const snippet = createElement("span", "message-snippet", message.snippet || "Sin vista previa");
    append(card, sender, date, subject, snippet, createDeliveryPill(message.deliveryStatus));
    card.addEventListener("click", () => selectMessage(message.id));
    item.append(card);
    return item;
  }

  function renderMessageList() {
    elements.list.replaceChildren();
    elements.list.setAttribute("aria-busy", "false");
    elements.listStatus.textContent = "";

    if (!state.messages.length) {
      const config = folders[state.folder];
      if (state.query) renderState("Sin coincidencias", `No encontramos mensajes para “${state.query}”.`, false);
      else renderState(config.emptyTitle, config.emptyText, false);
      elements.pagination.hidden = true;
      return;
    }

    const fragment = document.createDocumentFragment();
    state.messages.forEach((message) => fragment.append(createMessageCard(message)));
    elements.list.append(fragment);
    elements.pagination.hidden = !state.nextCursor;
    elements.loadMore.disabled = false;
    elements.loadMore.textContent = "Cargar más";
    updateFolderSummary();
  }

  function normalizeListPayload(payload) {
    const rawMessages = payload && Array.isArray(payload.messages)
      ? payload.messages
      : payload && Array.isArray(payload.items) ? payload.items : [];
    const messages = rawMessages.map(normalizeMessage).filter((message) => message.id);
    let nextCursor = payload && (payload.nextCursor || payload.next_cursor || null);
    if (!nextCursor && messages.length === LIMIT) nextCursor = messages[messages.length - 1].receivedAt || null;
    const total = Number(payload && (payload.totalCount ?? payload.total_count ?? payload.total));
    return { messages, nextCursor, total: Number.isFinite(total) ? total : null };
  }

  async function loadMessages(options) {
    const appendResults = Boolean(options && options.append);
    if (!navigator.onLine) {
      if (!state.messages.length) renderState("Sin conexión", "Reconecta para cargar tus mensajes.", true);
      return;
    }
    if (state.listController) state.listController.abort();
    const controller = new AbortController();
    state.listController = controller;
    state.loadingList = !appendResults;
    state.loadingMore = appendResults;

    if (appendResults) {
      elements.loadMore.disabled = true;
      elements.loadMore.textContent = "Cargando…";
    } else {
      renderLoadingList();
    }

    const params = new URLSearchParams({ folder: state.folder, limit: String(LIMIT) });
    if (state.query) params.set("q", state.query);
    if (appendResults && state.nextCursor) params.set("before", state.nextCursor);

    try {
      const payload = await apiFetch(`/api/messages?${params.toString()}`, { signal: controller.signal });
      if (controller.signal.aborted) return;
      const normalized = normalizeListPayload(payload || {});
      state.messages = appendResults ? state.messages.concat(normalized.messages) : normalized.messages;
      state.nextCursor = normalized.nextCursor;
      if (state.query) {
        state.resultTotal = normalized.total !== null
          ? normalized.total
          : (!state.nextCursor ? state.messages.length : null);
      } else {
        state.resultTotal = null;
        if (normalized.total !== null) state.counts[state.folder] = normalized.total;
        else if (!appendResults && !state.nextCursor) state.counts[state.folder] = normalized.messages.length;
      }
      readCounts(payload || {});
      renderCounts();
      renderMessageList();
    } catch (error) {
      if (error && error.name === "AbortError") return;
      const message = friendlyError(error, "No pudimos cargar los mensajes.");
      if (appendResults) {
        elements.loadMore.disabled = false;
        elements.loadMore.textContent = "Reintentar";
        showToast(message, true);
      } else {
        elements.listStatus.textContent = "";
        renderState("No se pudieron cargar", message, true);
      }
    } finally {
      if (state.listController === controller) state.listController = null;
      state.loadingList = false;
      state.loadingMore = false;
    }
  }

  async function refreshCounts() {
    try {
      const payload = await apiFetch("/api/messages?folder=inbox&limit=1");
      readCounts(payload || {});
    } catch (_error) {
      // Counts are supportive information; the active list still remains usable.
    }
  }

  function showReaderPlaceholder() {
    const section = createElement("section", "reader-placeholder");
    const symbol = createElement("div", "placeholder-symbol");
    symbol.append(createIcon("mail"));
    symbol.setAttribute("aria-hidden", "true");
    const title = createElement("h2", null, "Selecciona un mensaje");
    const text = createElement("p", null, "Elige un correo de la lista para leerlo aquí.");
    const compose = createElement("button", "secondary-button", "Redactar un correo");
    compose.type = "button";
    compose.addEventListener("click", () => openComposer());
    append(section, symbol, title, text, compose);
    elements.readerContent.replaceChildren(section);
  }

  function showReaderLoading() {
    const wrapper = createElement("div", "reader-loading");
    wrapper.setAttribute("role", "status");
    const spinner = createElement("div", "spinner");
    spinner.setAttribute("aria-hidden", "true");
    append(wrapper, spinner, createElement("span", null, "Abriendo mensaje…"));
    elements.readerContent.replaceChildren(wrapper);
  }

  function showReaderError(message, id) {
    const section = createElement("section", "error-state");
    const symbol = createElement("div", "state-symbol");
    symbol.append(createIcon("circle-alert"));
    symbol.setAttribute("aria-hidden", "true");
    const retry = createElement("button", "secondary-button", "Reintentar");
    retry.type = "button";
    retry.addEventListener("click", () => selectMessage(id, true));
    const heading = createElement("h2", null, "No se pudo abrir");
    heading.tabIndex = -1;
    append(section,
      symbol,
      heading,
      createElement("p", null, message),
      retry
    );
    elements.readerContent.replaceChildren(section);
    requestAnimationFrame(() => heading.focus());
  }

  function createToolbarButton(label, action, iconName, className) {
    const button = createElement("button", `secondary-button toolbar-button${className ? ` ${className}` : ""}`);
    button.type = "button";
    append(button, createIcon(iconName, "button-icon"), createElement("span", null, label));
    button.addEventListener("click", action);
    return button;
  }

  function attachmentId(attachment) {
    return String(attachment.id || attachment.attachmentId || attachment.attachment_id || "");
  }

  function renderReader(message) {
    const article = createElement("article", "message-reader-article");
    article.setAttribute("aria-labelledby", "opened-message-subject");

    const toolbar = createElement("div", "reader-toolbar");
    const reply = createToolbarButton("Responder", () => openComposer(message), "reply");
    const unread = createToolbarButton("Marcar no leído", () => markUnread(message), "mail");
    const spacer = createElement("span", "toolbar-spacer");
    const trashLabel = state.folder === "trash" ? "Restaurar" : "Mover a papelera";
    const trash = createToolbarButton(
      state.folder === "trash" ? "Restaurar" : "Papelera",
      () => toggleTrash(message),
      state.folder === "trash" ? "undo-2" : "trash-2"
    );
    trash.setAttribute("aria-label", trashLabel);
    if (state.folder === "trash") unread.hidden = true;
    append(toolbar, reply, unread, spacer, trash);

    const head = createElement("header", "message-head");
    const title = createElement("h2", null, message.subject);
    title.id = "opened-message-subject";
    title.tabIndex = -1;
    const senderRow = createElement("div", "sender-row");
    const avatar = createElement("div", "sender-avatar", displayName(message.sender).slice(0, 1) || "?");
    avatar.setAttribute("aria-hidden", "true");
    const senderCopy = createElement("div", "sender-copy");
    const primary = createElement("div", "sender-primary");
    const sender = createElement("strong", null, message.direction === "outbound" ? `De: ${displayName(message.sender)}` : displayName(message.sender));
    const time = createElement("time", null, formatFullDate(message.receivedAt));
    time.dateTime = message.receivedAt;
    primary.append(sender, time);
    const recipients = [];
    if (message.to.length) recipients.push(`Para: ${message.to.join(", ")}`);
    if (message.cc.length) recipients.push(`CC: ${message.cc.join(", ")}`);
    const details = createElement("p", "recipient-details", recipients.join("\n"));
    append(senderCopy, primary, details);
    append(senderRow, avatar, senderCopy);
    append(head, title, senderRow);

    if (message.deliveryStatus === "failed" || message.deliveryStatus === "unknown") {
      const failed = createElement(
        "p",
        "form-error",
        message.deliveryStatus === "unknown"
          ? "El proveedor no confirmó el resultado final. Reenviar podría crear un duplicado."
          : (message.deliveryError || "Este mensaje no pudo enviarse.")
      );
      failed.hidden = false;
      head.append(failed);
    }

    const body = createElement("section", "message-body");
    const pre = createElement("pre", null, message.text || "Este mensaje no tiene contenido de texto.");
    body.append(pre);
    if (message.hasHtml && !message.text) {
      body.append(createElement("p", "field-help", "El contenido HTML no se muestra para proteger tu sesión."));
    }

    append(article, toolbar, head, body);

    if (message.attachments.length) {
      const section = createElement("section", "attachment-section");
      const heading = createElement("h3", null, `${message.attachments.length} ${message.attachments.length === 1 ? "archivo adjunto" : "archivos adjuntos"}`);
      const grid = createElement("div", "attachment-grid");
      for (const rawAttachment of message.attachments) {
        const id = attachmentId(rawAttachment);
        if (!id) continue;
        const name = String(rawAttachment.filename || rawAttachment.name || "archivo");
        const size = Number(rawAttachment.byteSize ?? rawAttachment.byte_size ?? rawAttachment.size) || 0;
        const link = createElement("a", "attachment-link");
        link.href = `/api/attachments/${encodeURIComponent(id)}`;
        link.download = name;
        const icon = createElement("span", "attachment-icon");
        icon.append(createIcon("download"));
        const copy = createElement("span", "attachment-copy");
        append(copy,
          createElement("span", "attachment-name", name),
          createElement("span", "attachment-meta", size ? `${formatBytes(size)} · Descargar` : "Descargar")
        );
        append(link, icon, copy);
        grid.append(link);
      }
      append(section, heading, grid);
      article.append(section);
    }

    elements.readerContent.replaceChildren(article);
    requestAnimationFrame(() => title.focus());
  }

  function updateCardSelection() {
    elements.list.querySelectorAll(".message-card").forEach((card) => {
      const selected = card.dataset.messageId === state.selectedId;
      card.classList.toggle("is-selected", selected);
      const message = state.messages.find((item) => item.id === card.dataset.messageId);
      if (message) updateMessageCardAccessibility(card, message, selected);
    });
  }

  async function selectMessage(id, force) {
    if (!id || (state.selectedId === id && state.selectedMessage && !force)) {
      setMobileView("reader");
      requestAnimationFrame(() => {
        const title = byId("opened-message-subject");
        if (title) title.focus();
        else elements.reader.focus({ preventScroll: true });
      });
      return;
    }
    state.selectedId = id;
    state.selectedMessage = null;
    updateCardSelection();
    setMobileView("reader");
    showReaderLoading();
    elements.reader.setAttribute("aria-busy", "true");
    elements.reader.focus({ preventScroll: true });

    if (state.readerController) state.readerController.abort();
    const controller = new AbortController();
    state.readerController = controller;
    try {
      const payload = await apiFetch(`/api/messages/${encodeURIComponent(id)}`, { signal: controller.signal });
      if (controller.signal.aborted || state.selectedId !== id) return;
      const message = normalizeMessage(payload && payload.message ? payload.message : payload);
      state.selectedMessage = message;
      const listMessage = state.messages.find((item) => item.id === id);
      if (listMessage) listMessage.isRead = true;
      updateCardSelection();
      const card = byId(`message-${id}`);
      if (card) {
        card.classList.remove("is-unread");
        if (listMessage) updateMessageCardAccessibility(card, listMessage, true);
      }
      renderReader(message);
    } catch (error) {
      if (error && error.name === "AbortError") return;
      showReaderError(friendlyError(error, "No pudimos cargar este mensaje."), id);
    } finally {
      if (state.readerController === controller) {
        state.readerController = null;
        elements.reader.setAttribute("aria-busy", "false");
      }
    }
  }

  async function patchMessage(id, payload) {
    return apiFetch(`/api/messages/${encodeURIComponent(id)}`, {
      method: "PATCH",
      body: JSON.stringify(payload)
    });
  }

  async function markUnread(message) {
    try {
      await patchMessage(message.id, { isRead: false });
      const listMessage = state.messages.find((item) => item.id === message.id);
      if (listMessage) listMessage.isRead = false;
      const card = byId(`message-${message.id}`);
      if (card) {
        card.classList.add("is-unread");
        if (listMessage) updateMessageCardAccessibility(card, listMessage, true);
      }
      showToast("Mensaje marcado como no leído.");
      setMobileView("list");
      if (card) card.focus();
    } catch (error) {
      showToast(friendlyError(error, "No pudimos actualizar el mensaje."), true);
    }
  }

  function incrementCount(folder, difference) {
    if (Number.isFinite(state.counts[folder])) state.counts[folder] = Math.max(0, state.counts[folder] + difference);
  }

  async function toggleTrash(message) {
    const restoring = state.folder === "trash";
    const removedIndex = state.messages.findIndex((item) => item.id === message.id);
    try {
      await patchMessage(message.id, { isDeleted: !restoring });
      state.messages = state.messages.filter((item) => item.id !== message.id);
      incrementCount(state.folder, -1);
      if (restoring) incrementCount(message.direction === "outbound" ? "sent" : "inbox", 1);
      else incrementCount("trash", 1);
      state.selectedId = null;
      state.selectedMessage = null;
      renderCounts();
      renderMessageList();
      showReaderPlaceholder();
      setMobileView("list");
      showToast(restoring ? "Mensaje restaurado." : "Mensaje movido a la papelera.");
      const nextMessage = state.messages[Math.min(Math.max(removedIndex, 0), state.messages.length - 1)];
      requestAnimationFrame(() => {
        const nextCard = nextMessage ? byId(`message-${nextMessage.id}`) : null;
        if (nextCard) nextCard.focus();
        else elements.folderTitle.focus();
      });
    } catch (error) {
      showToast(friendlyError(error, "No pudimos mover el mensaje."), true);
    }
  }

  function switchFolder(folder) {
    if (!folders[folder]) return;
    const fromNavigation = elements.shell.dataset.mobileView === "nav";
    state.folder = folder;
    state.query = "";
    state.resultTotal = null;
    state.messages = [];
    state.nextCursor = null;
    state.selectedId = null;
    state.selectedMessage = null;
    elements.search.value = "";
    updateFolderControls();
    showReaderPlaceholder();
    setMobileView("list");
    state.navReturnFocus = null;
    loadMessages();
    if (fromNavigation) requestAnimationFrame(() => elements.folderTitle.focus());
  }

  function setOptionalRecipients(visible) {
    elements.optionalRecipients.hidden = !visible;
    elements.ccToggle.setAttribute("aria-expanded", String(visible));
    elements.ccToggle.textContent = visible ? "Ocultar CC / CCO" : "CC / CCO";
  }

  function clearComposer() {
    elements.form.reset();
    state.composeFiles = [];
    state.composeRequestId = null;
    elements.selectedFiles.replaceChildren();
    elements.composeError.hidden = true;
    elements.composeError.textContent = "";
    for (const field of [elements.to, elements.cc, elements.bcc]) {
      field.removeAttribute("aria-invalid");
    }
    setOptionalRecipients(false);
    setSending(false);
  }

  function quoteReply(message) {
    if (!message.text) return "";
    const quoted = message.text.split("\n").slice(0, 80).map((line) => `> ${line}`).join("\n");
    return `\n\n—\nEl ${formatFullDate(message.receivedAt)}, ${displayName(message.sender)} escribió:\n${quoted}`;
  }

  function openComposer(replyMessage) {
    state.returnFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    clearComposer();
    state.composeRequestId = uniqueId();
    if (replyMessage) {
      const recipient = replyMessage.replyTo || (replyMessage.direction === "inbound" ? replyMessage.sender : replyMessage.to[0] || "");
      elements.to.value = recipient;
      elements.subject.value = /^re:/i.test(replyMessage.subject) ? replyMessage.subject : `Re: ${replyMessage.subject}`;
      elements.text.value = quoteReply(replyMessage);
    }
    if (typeof elements.dialog.showModal === "function") elements.dialog.showModal();
    else elements.dialog.setAttribute("open", "");
    requestAnimationFrame(() => (replyMessage ? elements.text : elements.to).focus());
  }

  function closeComposer(force) {
    if (!force && elements.form.getAttribute("aria-busy") === "true") return;
    if (elements.dialog.open && typeof elements.dialog.close === "function") elements.dialog.close();
    else elements.dialog.removeAttribute("open");
  }

  function renderSelectedFiles() {
    elements.selectedFiles.replaceChildren();
    state.composeFiles.forEach((file, index) => {
      const item = createElement("li", "selected-file");
      const name = createElement("span", "selected-file-name", file.name);
      const size = createElement("span", "selected-file-size", formatBytes(file.size));
      const remove = createElement("button", "icon-button remove-file");
      remove.type = "button";
      remove.setAttribute("aria-label", `Quitar ${file.name}`);
      remove.append(createIcon("x"));
      remove.addEventListener("click", () => {
        state.composeFiles.splice(index, 1);
        renderSelectedFiles();
        const remainingButtons = elements.selectedFiles.querySelectorAll(".remove-file");
        const nextButton = remainingButtons[Math.min(index, remainingButtons.length - 1)];
        if (nextButton) nextButton.focus();
        else elements.attachments.focus();
      });
      append(item, name, size, remove);
      elements.selectedFiles.append(item);
    });
  }

  function validateFiles(files) {
    if (files.length > MAX_FILES) return `Puedes adjuntar hasta ${MAX_FILES} archivos.`;
    const total = files.reduce((sum, file) => sum + file.size, 0);
    if (total > MAX_ATTACHMENT_BYTES) return "Los adjuntos no pueden superar 3 MB en total.";
    return "";
  }

  function setComposeError(message) {
    elements.composeError.textContent = message || "";
    elements.composeError.hidden = !message;
  }

  function setSending(sending) {
    elements.form.setAttribute("aria-busy", String(sending));
    elements.sendButton.disabled = sending || !navigator.onLine;
    elements.composerClose.disabled = sending;
    elements.discard.disabled = sending;
    for (const control of [
      elements.to,
      elements.cc,
      elements.bcc,
      elements.subject,
      elements.text,
      elements.attachments,
      elements.ccToggle
    ]) {
      control.disabled = sending;
    }
    elements.selectedFiles.querySelectorAll(".remove-file").forEach((button) => {
      button.disabled = sending;
    });
    elements.buttonLabel.hidden = sending;
    elements.buttonProgress.hidden = !sending;
  }

  function validateRecipientField(field, required) {
    const addresses = field.value.split(/[;,\n]/).map((part) => part.trim()).filter(Boolean);
    const valid = (!required || addresses.length > 0) && addresses.every(
      (address) => /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(address)
    );
    if (valid) field.removeAttribute("aria-invalid");
    else field.setAttribute("aria-invalid", "true");
    return valid;
  }

  async function sendComposer(event) {
    event.preventDefault();
    setComposeError("");
    for (const field of [elements.to, elements.cc, elements.bcc]) {
      field.removeAttribute("aria-invalid");
    }
    const recipientChecks = [
      { field: elements.to, required: true, label: "Para" },
      { field: elements.cc, required: false, label: "CC" },
      { field: elements.bcc, required: false, label: "CCO" }
    ];
    const invalidRecipient = recipientChecks.find(
      ({ field, required }) => !validateRecipientField(field, required)
    );
    if (invalidRecipient) {
      if (invalidRecipient.field !== elements.to) setOptionalRecipients(true);
      setComposeError(`Revisa las direcciones del campo ${invalidRecipient.label}.`);
      invalidRecipient.field.focus();
      return;
    }
    const fileError = validateFiles(state.composeFiles);
    if (fileError) {
      setComposeError(fileError);
      return;
    }
    if (!elements.text.value.trim()) {
      setComposeError("Escribe el contenido del mensaje.");
      elements.text.focus();
      return;
    }

    const formData = new FormData();
    const submissionId = state.composeRequestId || uniqueId();
    state.composeRequestId = submissionId;
    formData.set("clientRequestId", submissionId);
    formData.set("to", elements.to.value.trim());
    formData.set("cc", elements.cc.value.trim());
    formData.set("bcc", elements.bcc.value.trim());
    formData.set("subject", elements.subject.value.trim());
    formData.set("text", elements.text.value);
    state.composeFiles.forEach((file) => formData.append("attachments", file, file.name));

    setSending(true);
    try {
      const result = await apiFetch("/api/messages/send", { method: "POST", body: formData });
      if (state.composeRequestId !== submissionId) return;
      if (result && result.deliveryStatus === "pending" && result.accepted !== true) {
        setComposeError("Este envío todavía se está procesando. Conservamos el borrador para que puedas comprobar su estado.");
        showToast("El envío sigue en proceso.");
        return;
      }
      setSending(false);
      closeComposer(true);
      showToast(result && result.deliveryStatus === "pending"
        ? "Mensaje aceptado; sincronizando su estado."
        : "Mensaje aceptado para envío.");
      incrementCount("sent", 1);
      renderCounts();
      if (state.folder === "sent") loadMessages();
    } catch (error) {
      const code = error instanceof ApiError && error.details && typeof error.details === "object"
        ? error.details.code
        : null;
      if (code === "outbox_unavailable" || code === "idempotency_conflict") {
        state.composeRequestId = uniqueId();
      }
      setComposeError(friendlyError(error, "No pudimos enviar el mensaje."));
    } finally {
      setSending(false);
    }
  }

  function showToast(message, isError) {
    const toast = createElement("div", `toast${isError ? " is-error" : ""}`, message);
    toast.setAttribute("role", isError ? "alert" : "status");
    elements.toastRegion.append(toast);
    window.setTimeout(() => toast.remove(), 4800);
  }

  function trapDialogFocus(event) {
    if (event.key !== "Tab" || !elements.dialog.open) return;
    const focusable = Array.from(elements.dialog.querySelectorAll(
      "button:not([disabled]), input:not([disabled]):not([type='hidden']), textarea:not([disabled]), [href], [tabindex]:not([tabindex='-1'])"
    )).filter((element) => !element.hidden && element.getClientRects().length > 0);
    if (!focusable.length) return;
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  }

  function trapNavigationFocus(event) {
    if (
      event.key !== "Tab" ||
      elements.shell.dataset.mobileView !== "nav" ||
      !tabletQuery.matches
    ) return;
    const focusable = Array.from(elements.sidebar.querySelectorAll(
      "button:not([disabled]), input:not([disabled]), [href], [tabindex]:not([tabindex='-1'])"
    )).filter((element) => !element.hidden && element.getClientRects().length > 0);
    if (!focusable.length) return;
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  }

  function handleGlobalKeys(event) {
    trapNavigationFocus(event);
    if (event.defaultPrevented) return;
    if (event.key === "Escape" && elements.shell.dataset.mobileView === "nav") {
      event.preventDefault();
      closeNavigation(true);
      return;
    }
    if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey) return;
    const target = event.target;
    const editing = target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement || (target instanceof HTMLElement && target.isContentEditable);
    if (elements.dialog.open || editing) return;
    if (event.key.toLowerCase() === "c") {
      event.preventDefault();
      openComposer();
    } else if (event.key === "/") {
      event.preventDefault();
      elements.search.focus();
    }
  }

  function handleListKeys(event) {
    if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) return;
    const cards = Array.from(elements.list.querySelectorAll(".message-card"));
    if (!cards.length) return;
    const current = cards.indexOf(document.activeElement);
    let next;
    if (event.key === "Home") next = 0;
    else if (event.key === "End") next = cards.length - 1;
    else if (event.key === "ArrowDown") next = Math.min(cards.length - 1, current + 1);
    else next = Math.max(0, current < 0 ? 0 : current - 1);
    event.preventDefault();
    cards[next].focus();
  }

  async function loadSession() {
    try {
      const session = await apiFetch("/api/session");
      state.session = session || {};
      const email = String(state.session.email || state.session.mailbox || "");
      elements.accountEmail.textContent = email || "Sesión autenticada";
      elements.accountName.textContent = "En línea";
      elements.presence.classList.add("is-online");
      document.title = email ? `Relead Mail · ${email}` : "Relead Mail";
      await loadMessages();
      refreshCounts();
    } catch (error) {
      elements.accountName.textContent = "Sin sesión";
      elements.accountEmail.textContent = "Cloudflare Access";
      renderState("No pudimos iniciar la sesión", friendlyError(error, "Recarga la página para volver a intentarlo."), true);
    }
  }

  document.querySelectorAll("[data-folder]").forEach((button) => {
    button.addEventListener("click", () => switchFolder(button.dataset.folder));
  });
  elements.composeButton.addEventListener("click", () => openComposer());
  elements.placeholderCompose.addEventListener("click", () => openComposer());
  elements.composerClose.addEventListener("click", () => closeComposer());
  elements.discard.addEventListener("click", () => closeComposer());
  elements.form.addEventListener("submit", sendComposer);
  elements.ccToggle.addEventListener("click", () => setOptionalRecipients(elements.optionalRecipients.hidden));
  elements.attachments.addEventListener("change", () => {
    const files = Array.from(elements.attachments.files || []);
    const error = validateFiles(files);
    if (error) {
      state.composeFiles = [];
      elements.attachments.value = "";
      setComposeError(error);
    } else {
      state.composeFiles = files;
      setComposeError("");
    }
    renderSelectedFiles();
  });
  elements.dialog.addEventListener("keydown", trapDialogFocus);
  elements.dialog.addEventListener("cancel", (event) => {
    if (elements.form.getAttribute("aria-busy") === "true") event.preventDefault();
  });
  elements.dialog.addEventListener("close", () => {
    const returnFocus = state.returnFocus;
    clearComposer();
    state.returnFocus = null;
    if (returnFocus && returnFocus.isConnected) returnFocus.focus();
  });
  elements.search.addEventListener("input", () => {
    window.clearTimeout(state.searchTimer);
    state.searchTimer = window.setTimeout(() => {
      state.query = elements.search.value.trim();
      state.resultTotal = null;
      state.nextCursor = null;
      state.selectedId = null;
      state.selectedMessage = null;
      showReaderPlaceholder();
      loadMessages();
    }, 350);
  });
  elements.refresh.addEventListener("click", () => {
    loadMessages();
    refreshCounts();
  });
  elements.loadMore.addEventListener("click", () => loadMessages({ append: true }));
  elements.menuButton.addEventListener("click", openNavigation);
  elements.sidebarClose.addEventListener("click", () => closeNavigation(true));
  elements.navBackdrop.addEventListener("click", () => closeNavigation(true));
  elements.readerBack.addEventListener("click", () => {
    setMobileView("list");
    const card = state.selectedId ? byId(`message-${state.selectedId}`) : null;
    if (card) card.focus();
  });
  elements.list.addEventListener("keydown", handleListKeys);
  document.addEventListener("keydown", handleGlobalKeys);
  window.addEventListener("online", () => {
    updateConnectionStatus();
    showToast("Conexión restablecida.");
    if (state.session) loadMessages();
  });
  window.addEventListener("offline", updateConnectionStatus);
  tabletQuery.addEventListener("change", () => {
    const navigationWasOpen = elements.shell.dataset.mobileView === "nav";
    if (!tabletQuery.matches && navigationWasOpen) {
      elements.shell.dataset.mobileView = "list";
      state.navReturnFocus = null;
    }
    syncResponsivePanels();
    requestAnimationFrame(() => {
      if (!tabletQuery.matches && navigationWasOpen) {
        const activeFolder = document.querySelector(".folder-button.is-active");
        if (activeFolder) activeFolder.focus();
      } else if (
        tabletQuery.matches &&
        elements.sidebar.inert &&
        elements.sidebar.contains(document.activeElement)
      ) {
        elements.menuButton.focus();
      }
    });
  });
  mobileQuery.addEventListener("change", syncResponsivePanels);

  updateFolderControls();
  syncResponsivePanels();
  updateConnectionStatus();
  renderCounts();
  loadSession();
}());
