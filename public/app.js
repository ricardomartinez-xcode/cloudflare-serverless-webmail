(function () {
  "use strict";

  const LIMIT = 30;
  const MAX_FILES = 10;
  const MAX_ATTACHMENT_BYTES = 3 * 1024 * 1024;
  const folders = {
    inbox: { label: "Recibidos", emptyTitle: "Tu bandeja está al día", emptyText: "Los mensajes nuevos aparecerán aquí." },
    sent: { label: "Enviados", emptyTitle: "Todavía no hay enviados", emptyText: "Los correos que envíes aparecerán aquí." },
    archive: { label:"Archivo", emptyTitle:"El archivo está vacío", emptyText:"Archiva un correo para quitarlo de la lista sin borrarlo." },
    starred: { label:"Destacados", emptyTitle:"Todavía no hay destacados", emptyText:"Destaca un correo para encontrarlo aquí." },
    spam: { label: "Spam", emptyTitle: "No hay spam", emptyText: "Los mensajes que marques como spam aparecerán aquí." },
    trash: { label: "Papelera", emptyTitle: "La papelera está vacía", emptyText: "Los mensajes eliminados aparecerán aquí." }
  };

  const byId = (id) => document.getElementById(id);
  const tabletQuery = window.matchMedia("(max-width: 860px)");
  const mobileQuery = window.matchMedia("(max-width: 680px)");
  const elements = {
    bootView: byId("boot-view"),
    authView: byId("auth-view"),
    authTitle: byId("auth-title"),
    authIntro: byId("auth-intro"),
    authMessage: byId("auth-message"),
    loginForm: byId("login-form"),
    ssoLogin: byId("sso-login"),
    loginIdentifier: byId("login-identifier"),
    loginPassword: byId("login-password"),
    loginSubmit: byId("login-submit"),
    turnstileContainer: byId("turnstile-container"),
    setupForm: byId("setup-form"),
    setupDisplayName: byId("setup-display-name"),
    setupPassword: byId("setup-password"),
    setupPasswordConfirm: byId("setup-password-confirm"),
    setupBackLogin: byId("setup-back-login"),
    requiredPasswordForm: byId("required-password-form"),
    requiredCurrentPassword: byId("required-current-password"),
    requiredNewPassword: byId("required-new-password"),
    requiredNewPasswordConfirm: byId("required-new-password-confirm"),
    recoveryForm: byId("recovery-form"),
    recoveryIdentifier: byId("recovery-identifier"),
    recoveryCode: byId("recovery-code"),
    showRecovery: byId("show-recovery"),
    authBackLogin: byId("auth-back-login"),
    requiredLogout: byId("required-logout"),
    skipLink: byId("skip-link"),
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
    composeFrom: byId("compose-from"),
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
    mailboxSelect: byId("mailbox-select"),
    mailboxAccessNote: byId("mailbox-access-note"),
    activeMailboxLabel: byId("active-mailbox-label"),
    adminButton: byId("admin-button"),
    changePasswordButton: byId("change-password-button"),
    logoutAllButton: byId("logout-all-button"),
    logoutButton: byId("logout-button"),
    presence: byId("presence-dot"),
    offlineBanner: byId("offline-banner"),
    toastRegion: byId("toast-region"),
    passwordDialog: byId("password-dialog"),
    passwordForm: byId("password-form"),
    passwordDialogClose: byId("password-dialog-close"),
    passwordCancel: byId("password-cancel"),
    passwordCurrent: byId("password-current"),
    passwordNew: byId("password-new"),
    passwordConfirm: byId("password-confirm"),
    passwordError: byId("password-error"),
    adminView: byId("admin-view"),
    adminBack: byId("admin-back-button"),
    adminTitle: byId("admin-title"),
    adminSearch: byId("admin-search"),
    adminCreate: byId("admin-create-button"),
    adminCombinedCreate: byId("admin-combined-create-button"),
    adminList: byId("admin-record-list"),
    adminListStatus: byId("admin-list-status"),
    adminDetail: byId("admin-detail-content"),
    adminDialog: byId("admin-dialog"),
    adminDialogForm: byId("admin-dialog-form"),
    adminDialogTitle: byId("admin-dialog-title"),
    adminDialogContent: byId("admin-dialog-content"),
    adminDialogError: byId("admin-dialog-error"),
    adminDialogClose: byId("admin-dialog-close"),
    adminDialogCancel: byId("admin-dialog-cancel"),
    adminDialogSubmit: byId("admin-dialog-submit"),
    sensitiveDialog: byId("sensitive-dialog"),
    sensitiveTitle: byId("sensitive-title"),
    sensitiveHelp: byId("sensitive-help"),
    sensitiveValue: byId("sensitive-value"),
    sensitiveCopy: byId("sensitive-copy"),
    sensitiveClose: byId("sensitive-close"),
    sensitiveDone: byId("sensitive-done")
  };

  const state = {
    session: null,
    csrfToken: null,
    authState: "boot",
    setupToken: null,
    activeMailboxId: null,
    section: "mail",
    adminTab: "users",
    adminRecords: [],
    adminSelectedId: null,
    adminSearchTimer: null,
    adminDialogMode: null,
    folder: "inbox",
    query: "",
    messages: [],
    resultTotal: null,
    bulkIds: new Set(),
    bulkBusy: false,
    selectedId: null,
    selectedMessage: null,
    nextCursor: null,
    counts: { inbox: null, sent: null, trash: null, spam: null, archive:null, starred:null },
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

  const protection = window.mailProtection(apiFetch);
  const drafts = window.mailDrafts({state,elements,mailbox:activeMailbox,protection,
    openComposer,optional:setOptionalRecipients,toast:showToast});
  const assistant = window.mailAssistant({
    state, api:apiFetch, canWrite:canBulk, mailbox:activeMailbox,
    search(term) {
      setMobileView("list");
      elements.search.value=term;
      elements.search.dispatchEvent(new Event("input"));
    },
    compose(draft,reply) {
      openComposer(reply);
      if (!elements.dialog.open) return;
      if (!reply) {
        elements.to.value=draft.to;
        elements.subject.value=draft.subject;
      }
      if (draft.text) elements.text.value=draft.text + (reply ? "\n"+elements.text.value : "");
    },
    organize(action,ids) {
      state.bulkIds=new Set(ids);
      return applyBulk(action);
    }
  });
  byId("ask-mail").onclick=assistant.open;
  byId("show-factor").onclick = protection.manage;
  byId("seal-text").onclick = () => {
    if (state.composeFiles.length) return setComposeError("Retira los adjuntos antes de cifrar el texto.");
    if (!elements.text.value.trim()) return setComposeError("Escribe el mensaje antes de cifrarlo.");
    if (!elements.text.readOnly) protection.seal(elements.text);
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
      html: String(message.html || message.htmlBody || message.html_body || body.html || ""),
      receivedAt: String(message.receivedAt || message.received_at || message.createdAt || ""),
      isRead: Boolean(message.isRead ?? message.is_read),
      isDeleted: Boolean(message.isDeleted ?? message.is_deleted),
      isArchived: Boolean(message.isArchived ?? message.is_archived),
      isStarred: Boolean(message.isStarred ?? message.is_starred),
      isSpam: Boolean(message.isSpam ?? message.is_spam),
      related: Array.isArray(message.related) ? message.related.slice(0,8) : [],
      imported: message.imported === true,
      bodyTruncated: message.bodyTruncated === true || message.bodyUnavailable === true,
      importedDate: typeof message.importedDate === "string" ? message.importedDate : "",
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
      if (code === "mailbox_full") return "No se entregó el mensaje. Falta espacio en uno de los buzones.";
      if (code === "internal_only") return "Tu cuenta solo permite enviar a buzones de RelNets Mail.";
      if (code === "internal_recipient_limit") return "Puedes incluir hasta 5 direcciones internas por mensaje.";
      if (code === "internal_fanout_limit") return "Las copias superan el límite total. Reduce los adjuntos o los destinatarios.";
      if (code === "delivery_outcome_unknown") {
        return "El proveedor no confirmó el resultado final. Reenviar podría crear un duplicado; comprueba la carpeta Enviados antes de crear otro mensaje.";
      }
      if (error.status === 401) return "Tu sesión expiró. Inicia sesión de nuevo.";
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
    const method = String(config.method || "GET").toUpperCase();
    headers.set("accept", "application/json");
    if (!["GET", "HEAD", "OPTIONS"].includes(method) && state.csrfToken) {
      headers.set("x-csrf-token", state.csrfToken);
    }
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
      const error = new ApiError(String(message || `Solicitud fallida (${response.status})`), response.status, payload);
      if (response.status === 401 && state.session && !path.startsWith("/api/auth/login")) {
        showLogin("Tu sesión expiró. Inicia sesión de nuevo.");
      }
      throw error;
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

  function activeMailbox() {
    const mailboxes = state.session && Array.isArray(state.session.mailboxes)
      ? state.session.mailboxes
      : [];
    return mailboxes.find((mailbox) => mailbox.id === state.activeMailboxId) || null;
  }

  function mailboxRoleLabel(role) {
    return role === "owner" ? "Propietario" : role === "member" ? "Miembro" : "Solo lectura";
  }

  function mailboxStatusLabel(status) {
    return status === "active" ? "Activo" : status === "pending" ? "Pendiente" :
      status === "failed" ? "Falló" : "Deshabilitado";
  }

  function setAuthMessage(message) {
    elements.authMessage.textContent = message || "";
    elements.authMessage.hidden = !message;
  }

  function setAuthPanel(panel, title, intro) {
    elements.loginForm.hidden = panel !== "login";
    elements.setupForm.hidden = panel !== "setup";
    elements.requiredPasswordForm.hidden = panel !== "password-change";
    elements.recoveryForm.hidden = panel !== "recovery";
    elements.authTitle.textContent = title;
    elements.authIntro.textContent = intro;
    byId("entry-nav").hidden = panel === "setup" || panel === "password-change";
    state.authState = panel;
    requestAnimationFrame(() => elements.authTitle.focus({ preventScroll: panel === "login" }));
  }

  function showAuthView() {
    elements.bootView.hidden = true;
    elements.shell.hidden = true;
    elements.shell.inert = true;
    elements.authView.hidden = false;
    elements.authView.inert = false;
    elements.skipLink.href = "#auth-main";
  }

  function showLogin(message) {
    assistant.clear();
    drafts.clear();
    protection.clear();
    renderStorage(null);
    state.session = null;
    state.csrfToken = null;
    state.activeMailboxId = null;
    state.selectedMessage = null;
    state.selectedId = null;
    state.messages = [];
    elements.readerContent.replaceChildren();
    elements.list.replaceChildren();
    state.section = "mail";
    if (state.listController) state.listController.abort();
    if (state.readerController) state.readerController.abort();
    for (const dialog of [byId("filter-dialog"),connectDialog, privacyDialog, elements.dialog, elements.passwordDialog, elements.adminDialog, elements.sensitiveDialog, byId("delete-dialog")]) {
      if (dialog && dialog.open) dialog.close();
    }
    showAuthView();
    setAuthPanel("login", "Iniciar sesión", "Accede a tu buzón de RelNets Mail.");
    setAuthMessage(message || "");
    elements.loginPassword.value = "";
    document.title = "RelNets Mail · Iniciar sesión";
  }

  function showSetup(token) {
    state.setupToken = token;
    state.session = null;
    state.csrfToken = null;
    showAuthView();
    setAuthPanel("setup", "Configurar cuenta", "Elige tu nombre visible y una frase de contraseña segura.");
    setAuthMessage("");
    document.title = "RelNets Mail · Configurar cuenta";
  }

  function showRequiredPassword() {
    showAuthView();
    setAuthPanel("password-change", "Actualiza tu contraseña", "Un administrador solicitó cambiar tu contraseña antes de continuar.");
    setAuthMessage("");
    document.title = "RelNets Mail · Cambiar contraseña";
  }

  function showMailView() {
    elements.bootView.hidden = true;
    elements.authView.hidden = true;
    elements.authView.inert = true;
    elements.shell.hidden = false;
    elements.shell.inert = false;
    elements.messageColumn.hidden = false;
    elements.reader.hidden = false;
    elements.adminView.hidden = true;
    state.section = "mail";
    elements.skipLink.href = "#message-reader";
  }

  function renderMailboxSelector() {
    const mailboxes = Array.isArray(state.session && state.session.mailboxes)
      ? state.session.mailboxes
      : [];
    elements.mailboxSelect.replaceChildren();
    for (const mailbox of mailboxes) {
      const option = document.createElement("option");
      option.value = String(mailbox.id);
      option.textContent = `${mailbox.address} · ${mailboxRoleLabel(mailbox.role)} · ${mailboxStatusLabel(mailbox.status)}`;
      elements.mailboxSelect.append(option);
    }
    const remembered = sessionStorage.getItem("relead.activeMailboxId");
    const selected = mailboxes.find((mailbox) => mailbox.id === remembered) ||
      mailboxes.find((mailbox) => mailbox.status === "active") || mailboxes[0] || null;
    state.activeMailboxId = selected ? selected.id : null;
    if (selected) elements.mailboxSelect.value = selected.id;
    elements.mailboxSelect.disabled = mailboxes.length < 2;
    updateMailboxUi();
  }

  function updateMailboxUi() {
    renderStorage(null);
    const mailbox = activeMailbox();
    const active = mailbox && mailbox.status === "active";
    const writable = active && mailbox.role !== "readonly";
    elements.activeMailboxLabel.textContent = mailbox ? mailbox.address : "Sin buzón asignado";
    elements.composeFrom.textContent = mailbox ? mailbox.address : "—";
    elements.composeButton.disabled = !writable;
    byId("drafts-open").disabled = !writable;
    elements.placeholderCompose.disabled = !writable;
    elements.mailboxAccessNote.textContent = !mailbox
      ? "No tienes buzones asignados."
      : !active
        ? `${mailboxStatusLabel(mailbox.status)} · el buzón no puede operar todavía.`
        : mailbox.role === "readonly"
          ? "Solo lectura · no puedes enviar ni modificar mensajes."
          : `${mailboxRoleLabel(mailbox.role)} · lectura y envío habilitados.`;
  }

  function syncResponsivePanels() {
    const view = elements.shell.dataset.mobileView || "list";
    const compact = tabletQuery.matches;
    const mobile = mobileQuery.matches;
    const navigationOpen = compact && view === "nav";
    const collapsed = !compact && elements.shell.dataset.navCollapsed === "true";
    elements.sidebar.inert = (compact && !navigationOpen) || collapsed;
    elements.messageColumn.inert = navigationOpen || (mobile && view !== "list");
    elements.reader.inert = navigationOpen || (mobile && view !== "reader");
    elements.adminView.inert = navigationOpen;
    for (const button of [elements.menuButton, byId("admin-menu-button")]) button.setAttribute("aria-expanded", String(compact ? navigationOpen : !collapsed));
    elements.navBackdrop.hidden = !navigationOpen;
  }

  function setMobileView(view) {
    elements.shell.dataset.mobileView = view;
    elements.shell.dataset.tabletReader = String(view === "reader");
    syncResponsivePanels();
  }

  function openNavigation() {
    if (!tabletQuery.matches) { elements.shell.dataset.navCollapsed = "false"; syncResponsivePanels(); requestAnimationFrame(() => byId("desktop-collapse").focus()); return; }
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
    if (state.session && state.session.user) {
      elements.accountName.textContent = state.session.user.displayName || state.session.user.login;
    }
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

  function renderStorage(storage) {
    const box = byId("mailbox-storage");
    const usage = byId("storage-usage");
    const meter = byId("storage-meter");
    const warning = byId("storage-warning");
    const used = storage?.usedBytes;
    const limit = storage?.limitBytes;
    box.hidden = !Number.isFinite(used) || used < 0;
    meter.hidden = box.hidden || !Number.isFinite(limit) || limit <= 0;
    warning.hidden = meter.hidden || used < limit * 0.9;
    usage.textContent = "";
    warning.textContent = "";
    meter.value = 0;
    if (box.hidden) return;
    if (meter.hidden) {
      usage.textContent = "Uso estimado: " + formatBytes(used);
      return;
    }
    const mib = bytes => (bytes / 1048576).toLocaleString("es-MX", { maximumFractionDigits: 2 });
    usage.textContent = "Uso estimado: " + mib(used) + " de " + mib(limit) + " MiB";
    meter.max = limit;
    meter.value = Math.min(used, limit);
    if (!warning.hidden) {
      warning.textContent = (used >= limit ? "Buzón lleno." : "Queda poco espacio.") + " La papelera también cuenta.";
    }
  }

  function readCounts(payload) {
    if (payload.mailboxId && payload.mailboxId !== state.activeMailboxId) return false;
    if (payload.storage) renderStorage(payload.storage);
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
    } else if (state.folder !== "trash" && activeMailbox() && activeMailbox().status === "active" && activeMailbox().role !== "readonly") {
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

  function canBulk() {
    const mailbox = activeMailbox();
    return Boolean(mailbox && mailbox.status === "active" && mailbox.role !== "readonly");
  }

  function syncBulk() {
    const bar = byId("message-bulk");
    bar.hidden = !canBulk();
    const selected = state.bulkIds.size;
    const loaded = state.messages.length;
    const all = byId("bulk-all");
    all.checked = loaded > 0 && selected === loaded;
    all.indeterminate = selected > 0 && selected < loaded;
    all.disabled = !loaded || state.bulkBusy || state.loadingList;
    byId("bulk-count").textContent = selected ? `${selected} seleccionados` : "";
    byId("bulk-clear").hidden = !selected;
    byId("bulk-clear").disabled = state.bulkBusy;
    byId("bulk-actions").hidden = !selected;
    const picked = state.messages.filter(m=>state.bulkIds.has(m.id));
    const allowFlags = !["spam","trash"].includes(state.folder);
    for (const button of document.querySelectorAll("[data-bulk]")) {
      const action = button.dataset.bulk;
      button.hidden = (action==="star" && (!allowFlags || !picked.some(m=>!m.isStarred))) ||
        (action==="unstar" && (!allowFlags || !picked.some(m=>m.isStarred))) ||
        (action==="archive" && (!allowFlags || !picked.some(m=>!m.isArchived))) ||
        (action==="unarchive" && (!allowFlags || !picked.some(m=>m.isArchived))) ||
        (action === "spam" && state.folder !== "inbox") ||
        (action === "notspam" && state.folder !== "spam") ||
        (action === "restore" && state.folder !== "trash") ||
        (action === "trash" && state.folder === "trash");
      button.disabled = state.bulkBusy || state.loadingList;
    }
    for (const input of elements.list.querySelectorAll(".message-check")) {
      input.checked = state.bulkIds.has(input.dataset.id);
      input.disabled = state.bulkBusy || state.loadingList;
      input.closest(".message-list-item").classList.toggle("is-checked", input.checked);
    }
  }

  function clearBulk() { state.bulkIds.clear(); syncBulk(); }

  function toggleBulkId(id, checked) {
    if (!canBulk() || state.bulkBusy) return;
    if (checked && state.bulkIds.size >= 500) showToast("Puedes seleccionar hasta 500 mensajes por operación.", true);
    else if (checked) state.bulkIds.add(id);
    else state.bulkIds.delete(id);
    syncBulk();
  }

  async function applyBulk(action) {
    const mailbox = activeMailbox();
    if (!canBulk() || state.bulkBusy || !state.bulkIds.size) return;
    const ids = [...state.bulkIds], folder = state.folder, query = state.query;
    state.bulkBusy = true; syncBulk();
    try {
      const result = await apiFetch("/api/messages/bulk", {method:"POST",body:JSON.stringify({mailboxId:mailbox.id,ids,action})});
      const labels = {star:"destacados",unstar:"sin estrella",archive:"archivados",unarchive:"desarchivados",read:"marcados como leídos", unread:"marcados como no leídos",trash:"movidos a la papelera",restore:"restaurados",spam:"movidos a Spam",notspam:"devueltos a Recibidos"};
      showToast(`${result.updated} mensajes ${labels[action]}.`);
      if (activeMailbox()?.id === mailbox.id && state.folder === folder && state.query === query) {
        clearBulk();
        if (ids.includes(state.selectedId)) {
          if (state.readerController) state.readerController.abort();
          state.selectedId = null; state.selectedMessage = null; showReaderPlaceholder();
          setMobileView("list");
        }
        await loadMessages();
      }
    } catch(error) { showToast(friendlyError(error,"No pudimos actualizar la selección."),true); }
    finally { state.bulkBusy = false; syncBulk(); }
  }

  byId("bulk-all").addEventListener("change", event => {
    if (event.target.checked) {
      state.bulkIds = new Set(state.messages.slice(0,500).map(message => message.id));
      if (state.messages.length > 500) showToast("Se seleccionaron los primeros 500 mensajes.");
    } else state.bulkIds.clear();
    syncBulk();
  });
  byId("bulk-clear").addEventListener("click", clearBulk);
  document.querySelectorAll("[data-bulk]").forEach(button => button.addEventListener("click", () => applyBulk(button.dataset.bulk)));

  function createMessageCard(message) {
    const item = createElement("li", "message-list-item");
    const card = createElement("button", "message-card");
    card.type = "button";
    card.id = `message-${message.id}`;
    card.dataset.messageId = message.id;
    card.classList.toggle("is-unread", !message.isRead);
    card.classList.toggle("is-selected", message.id === state.selectedId);
    updateMessageCardAccessibility(card, message, message.id === state.selectedId);

    const sender = createElement("span", "message-sender", (message.imported?"[Importado] ":"")+senderLabel(message));
    const date = createElement("time", "message-date", formatShortDate(message.receivedAt));
    date.dateTime = message.receivedAt;
    const subject = createElement("span", "message-subject", (message.isStarred ? "★ " : "") + message.subject);
    const snippet = createElement("span", "message-snippet", message.snippet || "Sin vista previa");
    append(card, sender, date, subject, snippet, createDeliveryPill(message.deliveryStatus));
    card.addEventListener("click", () => selectMessage(message.id));
    if (canBulk()) {
      const label = createElement("label","message-check-wrap");
      const check = document.createElement("input"); check.type = "checkbox"; check.className = "message-check";
      check.dataset.id = message.id; check.setAttribute("aria-label", `Seleccionar: ${message.subject}`);
      check.checked = state.bulkIds.has(message.id); check.disabled = state.bulkBusy;
      check.addEventListener("change", () => toggleBulkId(message.id,check.checked));
      label.append(check); item.append(label);
      item.classList.toggle("is-checked",check.checked);
    }
    item.append(card);
    return item;
  }

  function renderMessageList() {
    elements.list.replaceChildren();
    elements.list.setAttribute("aria-busy", "false");
    elements.listStatus.textContent = "";
    const currentIds = new Set(state.messages.map(message => message.id));
    for (const id of state.bulkIds) if (!currentIds.has(id)) state.bulkIds.delete(id);
    syncBulk();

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
    syncBulk();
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
    if (!appendResults) clearBulk();
    const mailbox = activeMailbox();
    if (!mailbox || mailbox.status !== "active") {
      state.messages = [];
      state.nextCursor = null;
      renderState(
        mailbox ? "Buzón no disponible" : "Sin buzones asignados",
        mailbox ? "Un administrador debe completar o reintentar su aprovisionamiento." : "Solicita a un administrador acceso a un buzón.",
        false
      );
      updateFolderSummary();
      syncBulk();
      return;
    }
    if (!navigator.onLine) {
      if (!state.messages.length) renderState("Sin conexión", "Reconecta para cargar tus mensajes.", true);
      return;
    }
    if (state.listController) state.listController.abort();
    const controller = new AbortController();
    state.listController = controller;
    state.loadingList = !appendResults;
    state.loadingMore = appendResults;
    syncBulk();

    if (appendResults) {
      elements.loadMore.disabled = true;
      elements.loadMore.textContent = "Cargando…";
    } else {
      renderLoadingList();
    }

    const params = new URLSearchParams({ folder: state.folder, limit: String(LIMIT) });
    params.set("mailboxId", mailbox.id);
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
      if (state.listController === controller) {
        state.listController = null;
        state.loadingList = false;
        state.loadingMore = false;
        syncBulk();
      }
    }
  }

  async function refreshCounts() {
    const session = state.session;
    const mailbox = activeMailbox();
    if (!mailbox || mailbox.status !== "active") return;
    try {
      const payload = await apiFetch(`/api/messages?folder=inbox&limit=1&mailboxId=${encodeURIComponent(mailbox.id)}`);
      if (state.session === session && state.activeMailboxId === mailbox.id) readCounts(payload || {});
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
    compose.disabled = !activeMailbox() || activeMailbox().status !== "active" || activeMailbox().role === "readonly";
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
    const writable = activeMailbox() && activeMailbox().status === "active" && activeMailbox().role !== "readonly";
    reply.hidden = !writable || message.imported;
    unread.hidden = unread.hidden || !writable;
    trash.hidden = !writable;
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
    append(senderCopy, primary, createElement("p", "recipient-details", message.sender), details);
    append(senderRow, avatar, senderCopy);
    append(head, title, senderRow);
    if(message.imported)head.append(createElement("p","field-help","Copia importada · Remitente no verificado"+(message.importedDate?" · Fecha original declarada: "+formatFullDate(message.importedDate):"")));
    if (writable && !message.isDeleted && !message.isSpam) {
      const flags=createElement("div","message-flags");
      const flag=(action,label)=>{
        const button=createElement("button","secondary-button",label);
        button.type="button";
        button.dataset.flag=action;
        button.onclick=()=>{
          if (!canBulk() || state.bulkBusy || state.selectedMessage!==message) return;
          state.bulkIds=new Set([message.id]);
          applyBulk(action);
        };
        flags.append(button);
      };
      flag(message.isStarred?"unstar":"star",message.isStarred?"★ Quitar estrella":"☆ Destacar");
      flag(message.isArchived?"unarchive":"archive",message.isArchived?"Desarchivar":"Archivar");
      toolbar.insertBefore(flags, spacer);
    }

    if (message.related.length) {
      const thread = createElement("details","related-mail");
      thread.append(createElement("summary",null,"Mensajes anteriores relacionados ("+message.related.length+")"),
        createElement("p","field-help","Relación sugerida por cabeceras del remitente. Verifica la identidad en cada mensaje."));
      for (const parent of message.related) {
        const item = createElement("button","text-button",formatFullDate(parent.at)+" · "+(parent.subject || "(Sin asunto)"));
        item.type = "button";
        item.onclick = () => selectMessage(parent.id);
        thread.append(item);
      }
      head.append(thread);
    }

    if (message.text && !message.bodyTruncated && activeMailbox()?.role === "owner") {
      const download = createToolbarButton("Exportar texto (.eml)", () => {
        if (state.selectedMessage !== message || activeMailbox()?.role !== "owner") return;
        if (confirm("Se guardará una copia en este dispositivo con el texto y las direcciones visibles, sin HTML, adjuntos ni CCO. ¿Descargar?")) {
          window.mailTextCopy(message);
        }
      }, "download");
      download.id = "export-text-eml";
      head.append(download);
    }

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
    let reader;
    if (message.hasHtml && message.html) {
      const profile = state.session?.privacy?.profile || "maximum";
      pre.hidden = profile !== "maximum";
      const htmlToggle = createElement("button", "secondary-button html-toggle", "Ver versión de texto");
      htmlToggle.type = "button";
      const frame = createElement("iframe", "message-html-frame");
      frame.title = "Versión HTML aislada del mensaje";
      frame.hidden = !pre.hidden;
      frame.loading = "lazy";
      frame.referrerPolicy = "no-referrer";
      try {
        reader = window.mailReader.mount(body, frame, message.html, message, profile,
          state.session?.imageProxy===true ? url=>fetch("/api/messages/"+encodeURIComponent(message.id)+"/remote-image",{
            method:"POST",credentials:"same-origin",mode:"same-origin",redirect:"error",cache:"no-store",
            signal:AbortSignal.timeout(30000),
            headers:{"Content-Type":"application/json","X-CSRF-Token":state.csrfToken||""},
            body:JSON.stringify({url,consent:true})
          }) : null);
      } catch {
        pre.hidden = false;
        body.prepend(createElement("p", "field-help", "Vista HTML no disponible. Se muestra solo texto."));
      }
      if (reader) {
        if (frame.hidden) htmlToggle.textContent = "Ver versión HTML segura";
        htmlToggle.addEventListener("click", () => {
          reader.setVisible(frame.hidden);
          pre.hidden = !frame.hidden;
          htmlToggle.textContent = frame.hidden ? "Ver versión HTML segura" : "Ver versión de texto";
        });
        const expand = createElement("button", "secondary-button html-expand", "Ampliar lectura");
        expand.type="button";
        expand.setAttribute("aria-pressed","false");
        expand.onclick=()=>{const active=frame.classList.toggle("expanded-reader");expand.setAttribute("aria-pressed",String(active));expand.textContent=active?"Reducir lectura":"Ampliar lectura";};
        body.prepend(htmlToggle,expand);
        body.append(frame);
      }
    } else if (message.hasHtml && !message.text) {
      body.append(createElement("p", "field-help", "La alternativa HTML no está disponible para mostrar."));
    }

    const ask=createElement("button","assistant-toggle","✦ Consultar al asistente");
    ask.type="button";
    ask.onclick=()=>assistant.open(message);
    body.prepend(ask);
    protection.reading(body,message,state.session?.summaries === true);
    window.mailReader?.warning(body, message, reader);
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
        grid.append(window.mailAttachments.card({
          id, name, size, blockedReason: rawAttachment.blockedReason
        }, createIcon("download"), formatBytes));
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
      const card = byId(`message-${id}`);
      if (!message.isRead && activeMailbox() && activeMailbox().role !== "readonly") {
        try {
          await patchMessage(id, { isRead: true });
          message.isRead = true;
          if (listMessage) listMessage.isRead = true;
          if (card) card.classList.remove("is-unread");
        } catch (_error) {
          // Reading still succeeds if the optional read-state update does not.
        }
      }
      if (controller.signal.aborted || state.selectedId !== id) return;
      updateCardSelection();
      if (card && listMessage) updateMessageCardAccessibility(card, listMessage, true);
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
      const original=message.isSpam?"spam":message.isArchived?"archive":message.direction==="outbound"?"sent":"inbox";
      incrementCount(original,restoring?1:-1);
      if (message.isStarred && !message.isSpam) incrementCount("starred",restoring?1:-1);
      incrementCount("trash",restoring?-1:1);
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
    if (state.section === "admin") closeAdmin();
    const fromNavigation = elements.shell.dataset.mobileView === "nav";
    clearBulk();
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
    drafts.clear();
    elements.form.reset();
    elements.text.readOnly = false;
    byId("seal-text").textContent = "Cifrar texto con OpenPGP";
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
    const mailbox = activeMailbox();
    if (!mailbox || mailbox.status !== "active" || mailbox.role === "readonly") {
      showToast("Este buzón no tiene permiso de envío.", true);
      return;
    }
    if (replyMessage?.imported) return showToast("Usa una dirección verificada en un mensaje nuevo.", true);
    if (replyMessage?.direction === "inbound") {
      const {sender, replyTo} = replyMessage;
      // A single untrusted header must never expand into multiple composer recipients.
      if ([sender, replyTo].some(value => /[,;\s<>\u0000-\u001f\u007f-\u009f\p{Cf}]/u.test(value))) {
        showToast("Dirección de respuesta ambigua. Redacta un mensaje nuevo con una dirección verificada.", true);
        return;
      }
      if (replyTo && replyTo !== sender && !window.confirm(
        "La respuesta irá a otra dirección.\nRemitente: " + sender + "\nDestino: " + replyTo +
        "\nVerifica el destino antes de compartir información. ¿Preparar respuesta?"
      )) return;
    }
    byId("internal-help").hidden = !state.session?.internalOnly;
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

  async function finishDraft(discard=false) {
    if (elements.form.getAttribute("aria-busy")==="true") return;
    if (!drafts.enabled()) return closeComposer();
    if (discard && !confirm("¿Eliminar el borrador cifrado y descartar los cambios?")) return;
    const request = state.composeRequestId;
    setSending(true);
    const ok = discard ? await drafts.remove() : await drafts.flush();
    if (request !== state.composeRequestId || !elements.dialog.open) return;
    setSending(false);
    if (!ok && !confirm("No se pudo actualizar el borrador. ¿Cerrar sin guardar los cambios de esta pestaña?")) return;
    closeComposer();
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
        drafts.dirty();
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
    byId("draft-enable").disabled = sending;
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
    if (elements.text.readOnly) elements.attachments.disabled = true;
    byId("seal-text").disabled = sending || elements.text.readOnly;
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
    if (elements.form.getAttribute("aria-busy")==="true" || !elements.dialog.open) return;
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
    if (state.composeFiles.length && elements.text.value.includes("-----BEGIN PGP MESSAGE-----")) {
      return setComposeError("Los adjuntos no se cifran. Retíralos para enviar este texto.");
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
    const domains = state.session?.internalDomains || [];
    const addresses = [...new Set(recipientChecks.flatMap(({field}) =>
      field.value.toLowerCase().split(/[;,\n]/).map(part => part.trim()).filter(Boolean)))];
    const localCount = addresses.filter(address => domains.includes(address.split("@")[1])).length;
    if (localCount && localCount !== addresses.length) {
      return setComposeError("Envía los destinatarios internos y externos en mensajes separados.");
    }
    if (!localCount && domains.length && state.session?.internalOnly) {
      return setComposeError("Tu cuenta solo permite enviar a buzones de RelNets Mail.");
    }
    if (localCount > 5) return setComposeError("Puedes incluir hasta 5 direcciones internas por mensaje.");
    if (!localCount && !state.session?.internalOnly && state.session?.smtp2go === true) {
      if(!confirm("SMTP2GO procesará el mensaje y sus adjuntos para la entrega externa. Confirma que los destinatarios mantienen una relación legítima contigo o han solicitado este mensaje. No se permite el correo no solicitado ni el reenvío automático. ¿Enviar?"))return;
      formData.set("smtp2goConsent","yes");
    }
    const submissionId = state.composeRequestId || uniqueId();
    state.composeRequestId = submissionId;
    formData.set("clientRequestId", submissionId);
    formData.set("mailboxId", activeMailbox().id);
    formData.set("from", activeMailbox().address);
    formData.set("to", elements.to.value.trim());
    formData.set("cc", elements.cc.value.trim());
    formData.set("bcc", elements.bcc.value.trim());
    formData.set("subject", elements.subject.value.trim());
    formData.set("text", elements.text.value);
    state.composeFiles.forEach((file) => formData.append("attachments", file, file.name));

    setSending(true);
    try {
      if (!await drafts.flush(true)) {
        return setComposeError("No se pudo actualizar el borrador. Comprueba la versión guardada antes de enviar.");
      }
      if (state.composeRequestId !== submissionId || !elements.dialog.open) return;
      const result = await apiFetch("/api/messages/send", { method: "POST", body: formData });
      if (state.composeRequestId !== submissionId) return;
      if (result && result.deliveryStatus === "pending" && result.accepted !== true) {
        setComposeError("Este envío todavía se está procesando. Conservamos el borrador para que puedas comprobar su estado.");
        showToast("El envío sigue en proceso.");
        return;
      }
      const removed = await drafts.remove();
      if (state.composeRequestId !== submissionId || !elements.dialog.open) return;
      if (!removed) showToast("Mensaje aceptado. Queda una copia local del borrador. Revisa Enviados antes de reenviar.",true);
      setSending(false);
      closeComposer(true);
      showToast(result?.transport === "internal" ? "Mensaje entregado en RelNets Mail."
        : result?.deliveryStatus === "pending" ? "Mensaje aceptado. Sincronizando su estado."
        : "Mensaje aceptado para envío.");
      incrementCount("sent", 1);
      renderCounts();
      if (state.folder === "sent" || (state.folder === "inbox" && addresses.includes(activeMailbox().address))) loadMessages();
      else refreshCounts();
    } catch (error) {
      const code = error instanceof ApiError && error.details && typeof error.details === "object"
        ? error.details.code
        : null;
      if (code === "outbox_unavailable" || code === "idempotency_conflict") {
        state.composeRequestId = uniqueId();
        drafts.dirty();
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
    if (byId("filter-dialog").open || byId("drafts-dialog").open || byId("protect-dialog").open || connectDialog.open || privacyDialog.open || byId("assistant").open) return;
    trapNavigationFocus(event);
    if (event.defaultPrevented) return;
    if (event.key === "Escape" && elements.shell.dataset.mobileView === "nav") {
      event.preventDefault();
      closeNavigation(true);
      return;
    }
    if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey) return;
    if (!state.session || state.section !== "mail") return;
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

  function setFormBusy(form, busy) {
    form.setAttribute("aria-busy", String(busy));
    form.querySelectorAll("button, input, select").forEach((control) => {
      control.disabled = busy;
    });
  }

  async function configureTurnstile() {
    try {
      const config = await apiFetch("/api/auth/config");
      for (const id of ["login-domain", "recovery-domain"]) {
        const select = byId(id);
        if (!select || !Array.isArray(config.mailDomains)) continue;
        const selected = select.value;
        select.options.length = 1;
        for (const domain of new Set(config.mailDomains)) {
          if (typeof domain === "string" && /^[a-z0-9.-]+$/i.test(domain)) {
            select.add(new Option("@" + domain, domain));
          }
        }
        select.value = selected;
        select.parentElement.hidden = select.options.length < 2;
      }
      const sso = config && config.sso;
      if (elements.ssoLogin) elements.ssoLogin.hidden = !(sso && sso.enabled === true);
      const signupLink = byId("signup-prompt");
      if (signupLink) signupLink.hidden = !config.individual?.domains?.length && !(sso?.enabled && Array.isArray(config.signup?.domains) && config.signup.domains.length);
      const turnstile = config && config.turnstile;
      if (!turnstile || turnstile.enabled !== true || !turnstile.siteKey) return;
      elements.turnstileContainer.hidden = false;
      elements.turnstileContainer.className = "cf-turnstile";
      elements.turnstileContainer.dataset.sitekey = turnstile.siteKey;
      elements.turnstileContainer.dataset.action = "login";
      if (!document.querySelector("script[data-turnstile-script]")) {
        const script = document.createElement("script");
        script.src = "https://challenges.cloudflare.com/turnstile/v0/api.js";
        script.async = true;
        script.defer = true;
        script.dataset.turnstileScript = "true";
        document.head.append(script);
      }
    } catch (_error) {
      // The login endpoint remains the authority if optional challenge config cannot load.
    }
  }

  const connectDialog=byId("mail-connect-dialog"),connectFile=byId("mail-connect-file"),connectStatus=byId("mail-connect-status"),connectSubmit=byId("mail-connect-submit");
  let connectMailbox=null,connectBusy=false;
  const connectGuides={
    gmail:["En Gmail abre Configuración → Ver todos los ajustes → Reenvío y correo POP/IMAP. Agrega el destino, confirma el mensaje de verificación recibido en RelNets y activa el reenvío conservando una copia.","https://support.google.com/mail/answer/10957?hl=es"],
    outlook:["En Outlook abre Configuración → Correo → Reenvío. Activa el reenvío al destino y conserva una copia de los mensajes.","https://support.microsoft.com/es-es/outlook/mail/turn-automatic-forwarding-on-or-off-in-outlook"],
    icloud:["En iCloud Mail abre Configuración → Reenvío de correo. Activa el reenvío al destino sin eliminar los mensajes originales.","https://support.apple.com/es-mx/guide/icloud/mm6b1a3960/icloud"],
    other:["Consulta los ajustes de reenvío de tu proveedor. Usa solo una cuenta que administras y conserva los mensajes originales.",""]
  };
  function connectGuide(){
    const [instructions,href]=connectGuides[byId("mail-connect-provider").value]||connectGuides.other;
    byId("mail-connect-instructions").textContent=instructions;
    const help=byId("mail-connect-help");help.hidden=!href;
    if(href)help.href=href;else help.removeAttribute("href");
  }
  byId("mail-connect-provider").addEventListener("change",connectGuide);
  byId("mail-connect-button").onclick=()=>{
    const mailbox=activeMailbox();
    if(!mailbox||mailbox.status!=="active")return showToast("Selecciona un buzón activo.",true);
    if(mailbox.role!=="owner")return showToast("Solo el propietario puede transferir correo.",true);
    connectMailbox={id:mailbox.id,address:mailbox.address};
    connectDialog.querySelector(".composer-fields").scrollTop=0;
    byId("mail-connect-destination").textContent=mailbox.address;
    connectFile.value="";connectStatus.textContent="";connectGuide();connectDialog.showModal();
  };
  connectDialog.addEventListener("close",()=>{
    connectMailbox=null;
    connectFile.value="";
    byId("mail-connect-destination").textContent="";
    connectStatus.textContent="";
  });
  byId("mail-connect-close").onclick=()=>{if(!connectBusy)connectDialog.close();};
  connectDialog.addEventListener("cancel",event=>{if(connectBusy)event.preventDefault();});
  byId("mail-connect-copy").onclick=async()=>{
    if(!connectMailbox)return;
    try{await navigator.clipboard.writeText(connectMailbox.address);connectStatus.textContent="Dirección copiada.";}
    catch{connectStatus.textContent="Copia manualmente la dirección del destino.";}
  };
  byId("mail-connect-archive").onclick=()=>{if(!connectBusy){connectDialog.close();switchFolder("archive");}};
  byId("mail-connect-import").addEventListener("submit",async event=>{
    event.preventDefault();
    if(connectBusy||!connectMailbox||activeMailbox()?.id!==connectMailbox.id)return;
    const files=Array.from(connectFile.files);
    if (!files.length || files.length>10 || files.some(f=>!f.name.toLowerCase().endsWith(".eml") || !f.size || f.size>2097152)) {
      connectStatus.textContent="Selecciona entre 1 y 10 archivos EML de hasta 2 MiB cada uno.";
      return;
    }
    const current=connectMailbox;
    const valid=()=>current===connectMailbox && activeMailbox()?.id===current.id;
    let added=0, duplicates=0;
    const report=()=>`Importados · ${added}. Duplicados · ${duplicates}. Pendientes · ${files.length-added-duplicates}.`;
    connectBusy=connectSubmit.disabled=connectFile.disabled=true;
    try{
      for (const file of files) {
        if(!valid()) return;
        connectStatus.textContent=`Importando ${added+duplicates+1} de ${files.length}…`;
        const result=await apiFetch("/api/messages/import?mailboxId="+encodeURIComponent(current.id),{
          method:"POST",headers:{"Content-Type":"message/rfc822"},body:file,signal:AbortSignal.timeout(30000)});
        if(!valid()) return;
        if(result.duplicate) duplicates++;
        else added++;
      }
      connectStatus.textContent=files.length>1 ? report() : duplicates ? "Esta copia ya estaba importada." : "Copia importada en Archivados.";
      connectFile.value="";
    }catch(error){
      if(!valid()) return;
      const detail=error instanceof ApiError && [400,409,413,415,429,503].includes(error.status) && error.details?.error
        ? error.details.error : friendlyError(error,"No se confirmó la importación. Puedes repetir el mismo archivo sin duplicarlo.");
      connectStatus.textContent=(files.length>1 ? report()+" Selecciona solo los pendientes. " : "")+detail;
    } finally {
      connectBusy=connectSubmit.disabled=connectFile.disabled=false;
      if (valid() && added) {
        if(state.folder==="archive") loadMessages();
        else refreshCounts();
      }
      if(connectDialog.open)connectStatus.scrollIntoView({block:"nearest"});
    }
  });

  const privacyDialog = byId("privacy-dialog");
  const privacyForm = byId("privacy-form");
  const privacyPath = "/api/preferences/privacy";
  let privacyRead = 0;
  let savingPrivacy = false;

  const sessionPanel = byId("account-sessions");
  const sessionPath = "/api/account/sessions";
  const sessionStatus = byId("session-status");
  const sessionList = byId("session-list");
  const securityEvents = byId("security-activity");
  const closeOthers = byId("revoke-others");
  const sessionRefresh = byId("session-refresh");
  const eventLabels = {
    "auth.mfa_enabled":"Clave de acceso activada",
    "auth.mfa_removed":"Clave de acceso desactivada",
    "auth.mfa_recovered":"Código de rescate usado",
    "auth.login_succeeded": "Inicio de sesión",
    "auth.oidc_linked": "Cuenta de RelNets SSO vinculada",
    "auth.oidc_unlinked": "Cuenta de RelNets SSO desvinculada",
    "auth.oidc_login_succeeded": "Inicio de sesión con SSO",
    "auth.login_failed": "Intento de acceso fallido",
    "auth.logout": "Cierre de sesión",
    "auth.logout_all": "Cierre de todas las sesiones",
    "auth.session_revoked": "Revocación de acceso",
    "auth.password_changed": "Cambio de contraseña",
    "auth.recovery_code_consumed": "Uso de código de recuperación"
  };
  let sessionRequest = 0;

  function sessionTime(value, label = "") {
    const time = createElement("time", null, label + new Date(value).toLocaleString("es-MX", {
      dateStyle:"medium", timeStyle:"short"
    }));
    time.dateTime = value;
    return time;
  }

  const oidcStatus = byId("oidc-status");
  const oidcAction = byId("oidc-action");
  const oidcPath = "/api/account/oidc";

  async function loadOidcStatus(current) {
    oidcStatus.textContent = "Consultando acceso…";
    try {
      const data = await apiFetch(oidcPath, {signal:AbortSignal.timeout(8000)});
      if (current !== sessionRequest || !privacyDialog.open) return;
      const link = data.action === "link";
      oidcStatus.textContent = data.linked ? "Cuenta vinculada." : "Cuenta sin vincular.";
      if (!data.enabled) oidcStatus.textContent += " El acceso centralizado está desactivado.";
      else if (data.mfa) oidcStatus.textContent += " Usa tu contraseña y tu clave de acceso de Mail.";
      else if (!data.action && !data.linked) oidcStatus.textContent += " Vinculación no disponible para esta cuenta.";
      if (!link && data.action !== "unlink") return;
      if (!data.fresh) {
        oidcStatus.textContent += " Para hacer cambios, vuelve a entrar con tu contraseña de Mail y abre este panel en los siguientes cinco minutos.";
        return;
      }
      oidcAction.hidden = false;
      oidcAction.disabled = false;
      oidcAction.textContent = link ? "Vincular RelNets SSO" : "Desvincular RelNets SSO";
      oidcAction.onclick = async () => {
        if (current !== sessionRequest || !confirm(link
          ? "Se abrirá Keycloak. Confirma tu identidad con el mismo correo verificado de Mail. Podrás entrar con ambas cuentas."
          : "Se cerrarán las demás sesiones de Mail. ¿Desvincular RelNets SSO?")) return;
        oidcAction.disabled = true;
        try {
          const result = await apiFetch(oidcPath, {method:link ? "POST" : "DELETE"});
          if (current !== sessionRequest) return;
          if (!link) return loadAccountSessions("Se desvinculó SSO y se cerraron las demás sesiones.");
          const url = new URL(result.authorize);
          if (url.origin !== "https://sso.relnets.com" || url.pathname !== "/realms/relnets-mail/protocol/openid-connect/auth") throw new Error();
          location.assign(url.href);
        } catch {
          if (current === sessionRequest) oidcStatus.textContent = "No se pudo cambiar el acceso. Pulsa Actualizar y verifica tu sesión.";
        }
      };
    } catch {
      if (current === sessionRequest) oidcStatus.textContent = "No se pudo consultar el acceso centralizado.";
    }
  }

  function clearSessionPanel() {
    sessionRequest++;
    oidcAction.hidden = true;
    oidcAction.onclick = null;
    oidcStatus.textContent = "";
    sessionList.replaceChildren();
    securityEvents.replaceChildren();
    sessionStatus.textContent = "";
    closeOthers.hidden = true;
    closeOthers.disabled = false;
    byId("recent-security").hidden = true;
    sessionRefresh.disabled = false;
  }

  function selectSecuritySection(sessions) {
    clearSessionPanel();
    privacyForm.hidden = sessions;
    sessionPanel.hidden = !sessions;
    byId("show-privacy").setAttribute("aria-pressed", String(!sessions));
    byId("show-sessions").setAttribute("aria-pressed", String(sessions));
    if (sessions) loadAccountSessions();
  }

  function renderAccountSessions(data) {
    for (const session of data.sessions) {
      const item = createElement("li", session.current ? "current-session" : null);
      const info = createElement("div");
      append(info, createElement("strong", null, session.current ? "Esta sesión · " + session.device : session.device),
        sessionTime(session.createdAt, "Inicio · "), sessionTime(session.lastSeenAt, "Última actividad · "));
      if (session.idleExpiresAt) info.append(sessionTime(session.idleExpiresAt,"Si sigue inactiva, vence · "));
      item.append(info);
      if (!session.current) {
        const button = createElement("button", "text-button", "Cerrar sesión");
        button.type = "button";
        button.setAttribute("aria-label", "Cerrar sesión en " + session.device);
        button.addEventListener("click", () => revokeSessions(session.id,
          "¿Cerrar la sesión de " + session.device + "? Se conservará esta sesión."));
        item.append(button);
      }
      sessionList.append(item);
    }
    closeOthers.hidden = !data.sessions.some(item => !item.current);
    for (const event of data.events) {
      const label = eventLabels[event.action];
      if (!label) continue;
      const row = createElement("li");
      append(row, createElement("span", null, label), sessionTime(event.at));
      securityEvents.append(row);
    }
    byId("recent-security").hidden = !securityEvents.childElementCount;
  }

  async function loadAccountSessions(notice = "") {
    clearSessionPanel();
    const current = sessionRequest;
    sessionRefresh.disabled = true;
    sessionStatus.textContent = notice || "Consultando sesiones…";
    try {
      const data = await apiFetch(sessionPath, {signal:AbortSignal.timeout(10000)});
      if (current !== sessionRequest || !privacyDialog.open) return;
      renderAccountSessions(data);
      loadOidcStatus(current);
      sessionStatus.textContent = notice;
    } catch {
      if (current !== sessionRequest) return;
      sessionStatus.textContent = notice + " No se pudieron consultar las sesiones. Pulsa Actualizar.";
    } finally {
      if (current === sessionRequest) sessionRefresh.disabled = false;
    }
  }

  async function revokeSessions(target, question) {
    if (!state.session || sessionRefresh.disabled || !confirm(question)) return;
    const current = ++sessionRequest;
    sessionPanel.querySelectorAll("button").forEach(button => { button.disabled = true; });
    sessionStatus.textContent = "Cerrando sesiones…";
    sessionStatus.focus();
    try {
      const result = await apiFetch(sessionPath, {
        method:"POST", body:JSON.stringify({target}), signal:AbortSignal.timeout(10000)
      });
      if (current !== sessionRequest) return;
      await loadAccountSessions("Sesiones cerradas: " + result.revoked + ". Esta sesión sigue activa.");
    } catch {
      if (current !== sessionRequest) return;
      clearSessionPanel();
      sessionStatus.textContent = "No se pudo confirmar el cierre. Pulsa Actualizar para comprobarlo.";
    }
  }

  byId("show-privacy").addEventListener("click", () => selectSecuritySection(false));
  byId("show-sessions").addEventListener("click", () => selectSecuritySection(true));
  sessionRefresh.addEventListener("click", () => loadAccountSessions());
  closeOthers.addEventListener("click", () => revokeSessions("others",
    "¿Cerrar todas las demás sesiones de correo? Esta sesión seguirá activa."));
  privacyDialog.addEventListener("close", clearSessionPanel);

  function privacyBusy(busy) {
    byId("privacy-choices").disabled = busy;
    byId("privacy-save").disabled = busy;
    byId("privacy-reset").disabled = busy;
  }

  function applyPrivacy(session, settings) {
    if (session !== state.session) return;
    const previous = session.privacy?.profile || "maximum";
    session.privacy = settings;
    if (previous !== (settings?.profile || "maximum") && state.selectedMessage) {
      renderReader(state.selectedMessage);
    }
  }

  async function refreshPrivacy(session) {
    const current = ++privacyRead;
    try {
      const settings = await apiFetch(privacyPath, {signal: AbortSignal.timeout(5000)});
      if (current !== privacyRead || session !== state.session) return;
      if (!["balanced","maximum","compatibility"].includes(settings?.profile) ||
          !Number.isSafeInteger(settings.revision)) throw new Error();
      applyPrivacy(session, settings);
      privacyForm.elements.profile.value = settings.profile;
      privacyBusy(false);
      byId("privacy-status").textContent = "";
    } catch {
      if (current !== privacyRead || session !== state.session) return;
      applyPrivacy(session, null);
      privacyBusy(true);
      privacyForm.reset();
      byId("privacy-status").textContent = "No se pudo leer tu perfil. Usamos protección máxima hasta volver a consultarlo.";
    }
  }

  byId("privacy-button").addEventListener("click", () => {
    if (!state.session) return;
    privacyBusy(true);
    privacyForm.reset();
    byId("privacy-status").textContent = "Consultando preferencias…";
    selectSecuritySection(false);
    privacyDialog.showModal();
    refreshPrivacy(state.session);
  });
  byId("privacy-close").addEventListener("click", () => privacyDialog.close());
  privacyDialog.addEventListener("cancel", event => {
    if (savingPrivacy) event.preventDefault();
  });
  byId("privacy-reset").addEventListener("click", () => {
    privacyForm.elements.profile.value = "balanced";
    byId("privacy-status").textContent = "Pulsa Guardar para aplicar el perfil recomendado.";
  });
  privacyForm.addEventListener("submit", async event => {
    event.preventDefault();
    const session = state.session;
    if (savingPrivacy || !session?.privacy || byId("privacy-save").disabled) return;
    const profile = privacyForm.elements.profile.value;
    savingPrivacy = true;
    privacyBusy(true);
    byId("privacy-close").disabled = true;
    byId("show-sessions").disabled = true;
    byId("privacy-status").textContent = "Guardando…";
    try {
      const settings = await apiFetch(privacyPath, {
        method: "PUT", body: JSON.stringify({profile, revision: session.privacy.revision}),
        signal: AbortSignal.timeout(10000)
      });
      if (session !== state.session) return;
      applyPrivacy(session, settings);
      privacyDialog.close();
      showToast("Perfil de privacidad guardado.");
    } catch (error) {
      if (session !== state.session) return;
      byId("privacy-status").textContent = friendlyError(error, "No se pudo confirmar el cambio. Vuelve a abrir el panel.");
      if (error.status !== 409) privacyBusy(false);
    } finally {
      savingPrivacy = false;
      byId("privacy-close").disabled = false;
      byId("show-sessions").disabled = false;
    }
  });

  async function loadSession() {
    try {
      const session = await apiFetch("/api/auth/session");
      state.session = session || {};
      state.csrfToken = session && session.csrfToken ? String(session.csrfToken) : null;
      if (!state.csrfToken || !state.session.user) throw new Error("Invalid session payload");
      if (state.session.user.mustChangePassword) {
        showRequiredPassword();
        return;
      }
      showMailView();
      const query = new URLSearchParams(location.search);
      if (query.get("sso_link") === "complete" || query.get("auth_error") === "sso") {
        history.replaceState(null, "", location.pathname);
        if (query.has("auth_error")) showToast("No se pudo completar el acceso con SSO.", true);
        else {
          privacyDialog.showModal();
          selectSecuritySection(true);
        }
      }
      renderMailboxSelector();
      elements.accountName.textContent = state.session.user.displayName || state.session.user.login;
      elements.accountEmail.textContent = state.session.user.email;
      elements.adminButton.hidden = state.session.user.globalRole !== "admin";
      elements.presence.classList.add("is-online");
      document.title = `RelNets Mail · ${state.session.user.displayName || state.session.user.login}`;
      state.messages = [];
      state.selectedId = null;
      state.selectedMessage = null;
      state.counts = { inbox: null, sent: null, trash: null, spam: null, archive:null, starred:null };
      renderCounts();
      showReaderPlaceholder();
      refreshPrivacy(state.session);
      await loadMessages();
    } catch (error) {
      if (error instanceof ApiError && error.status !== 401) {
        showLogin("No pudimos verificar la sesión. Inténtalo de nuevo.");
      } else {
        showLogin(new URLSearchParams(location.search).has("auth_error") ? "No se pudo completar el acceso o registro. Comprueba tu identidad y elige otra dirección si es necesario." : "");
      }
    }
  }

  async function submitLogin(event) {
    event.preventDefault();
    setAuthMessage("");
    setFormBusy(elements.loginForm, true);
    try {
      const challenge = elements.turnstileContainer.querySelector("[name='cf-turnstile-response']");
      let result = await apiFetch("/api/auth/login", {
        method: "POST",
        body: JSON.stringify({
          identifier: elements.loginIdentifier.value.trim(),
          domain: byId("login-domain")?.value || "",
          password: elements.loginPassword.value,
          turnstileToken: challenge ? challenge.value : ""
        })
      });
      elements.loginPassword.value = "";
      if (result?.factor === "login") result = await protection.authenticate(result);
      state.csrfToken = result?.csrfToken || null;
      await loadSession();
      if (result?.recovered) showToast("Código usado. Registra otra clave de acceso en Seguridad y privacidad.");
    } catch (error) {
      setAuthMessage(error instanceof ApiError && error.status === 401
        ? "No se pudo iniciar sesión. Revisa el usuario y la contraseña. Si hubo varios intentos, espera antes de volver a intentar o utiliza un código de recuperación."
        : friendlyError(error, "No pudimos iniciar sesión."));
      if (window.turnstile && typeof window.turnstile.reset === "function") window.turnstile.reset();
    } finally {
      setFormBusy(elements.loginForm, false);
    }
  }

  async function submitSetup(event) {
    event.preventDefault();
    setAuthMessage("");
    if (elements.setupPassword.value !== elements.setupPasswordConfirm.value) {
      setAuthMessage("Las contraseñas no coinciden.");
      elements.setupPasswordConfirm.focus();
      return;
    }
    setFormBusy(elements.setupForm, true);
    try {
      const result = await apiFetch("/api/auth/setup", {
        method: "POST",
        body: JSON.stringify({
          token: state.setupToken,
          password: elements.setupPassword.value,
          displayName: elements.setupDisplayName.value.trim()
        })
      });
      state.setupToken = null;
      state.csrfToken = result && result.csrfToken ? result.csrfToken : null;
      elements.setupForm.reset();
      await loadSession();
      showToast("Cuenta configurada correctamente.");
    } catch (error) {
      setAuthMessage(friendlyError(error, "El enlace no es válido o ya venció."));
    } finally {
      setFormBusy(elements.setupForm, false);
    }
  }

  async function submitRecovery(event) {
    event.preventDefault();
    setAuthMessage("");
    setFormBusy(elements.recoveryForm, true);
    try {
      const result = await apiFetch("/api/auth/recovery-code", {
        method: "POST",
        body: JSON.stringify({
          identifier: elements.recoveryIdentifier.value.trim(),
          domain: byId("recovery-domain")?.value || "",
          code: elements.recoveryCode.value.trim()
        })
      });
      const path = String(result && result.setupPath || "");
      const token = new URLSearchParams(path.split("?", 2)[1] || "").get("token");
      if (!token) throw new Error("Missing setup token");
      elements.recoveryForm.reset();
      showSetup(token);
    } catch (error) {
      setAuthMessage(error instanceof ApiError && error.status === 401
        ? "No se pudo iniciar sesión. Revisa el usuario y la contraseña. Si hubo varios intentos, espera antes de volver a intentar o utiliza un código de recuperación."
        : friendlyError(error, "No pudimos validar el código."));
    } finally {
      setFormBusy(elements.recoveryForm, false);
    }
  }

  async function submitRequiredPassword(event) {
    event.preventDefault();
    setAuthMessage("");
    if (elements.requiredNewPassword.value !== elements.requiredNewPasswordConfirm.value) {
      setAuthMessage("Las contraseñas no coinciden.");
      return;
    }
    setFormBusy(elements.requiredPasswordForm, true);
    try {
      const result = await apiFetch("/api/auth/change-password", {
        method: "POST",
        body: JSON.stringify({
          currentPassword: elements.requiredCurrentPassword.value,
          newPassword: elements.requiredNewPassword.value
        })
      });
      state.csrfToken = result && result.csrfToken ? result.csrfToken : null;
      elements.requiredPasswordForm.reset();
      await loadSession();
      showToast("Contraseña actualizada.");
    } catch (error) {
      setAuthMessage(friendlyError(error, "No pudimos actualizar la contraseña."));
    } finally {
      setFormBusy(elements.requiredPasswordForm, false);
    }
  }

  async function logout(allSessions) {
    if (allSessions && !window.confirm("¿Cerrar todas las sesiones de esta cuenta?")) return;
    try {
      await apiFetch(allSessions ? "/api/auth/logout-all" : "/api/auth/logout", {
        method: "POST",
        body: "{}"
      });
    } catch (error) {
      if (!(error instanceof ApiError) || error.status !== 401) {
        showToast(friendlyError(error, "No pudimos cerrar la sesión."), true);
        return;
      }
    }
    showLogin(allSessions ? "Se cerraron todas las sesiones." : "Sesión cerrada.");
  }

  function openPasswordDialog() {
    elements.passwordForm.reset();
    elements.passwordError.hidden = true;
    elements.passwordDialog.showModal();
    requestAnimationFrame(() => elements.passwordCurrent.focus());
  }

  async function submitPasswordDialog(event) {
    event.preventDefault();
    elements.passwordError.hidden = true;
    if (elements.passwordNew.value !== elements.passwordConfirm.value) {
      elements.passwordError.textContent = "Las contraseñas no coinciden.";
      elements.passwordError.hidden = false;
      return;
    }
    setFormBusy(elements.passwordForm, true);
    try {
      const result = await apiFetch("/api/auth/change-password", {
        method: "POST",
        body: JSON.stringify({
          currentPassword: elements.passwordCurrent.value,
          newPassword: elements.passwordNew.value
        })
      });
      state.csrfToken = result && result.csrfToken ? result.csrfToken : null;
      elements.passwordDialog.close();
      showToast("Contraseña actualizada; las demás sesiones fueron revocadas.");
      await loadSession();
    } catch (error) {
      elements.passwordError.textContent = friendlyError(error, "No pudimos cambiar la contraseña.");
      elements.passwordError.hidden = false;
    } finally {
      setFormBusy(elements.passwordForm, false);
    }
  }

  function setupTokenFromLocation() {
    if (!location.hash.startsWith("#/setup?")) return null;
    const token = new URLSearchParams(location.hash.slice(location.hash.indexOf("?") + 1)).get("token");
    history.replaceState(null, "", `${location.pathname}${location.search}`);
    return token && /^[A-Za-z0-9_-]{43}$/.test(token) ? token : null;
  }

  async function bootstrap() {
    updateConnectionStatus();
    await configureTurnstile();
    const token = setupTokenFromLocation();
    if (token) {
      showSetup(token);
      return;
    }
    await loadSession();
  }

  function setAdminTab(tab) {
    state.adminTab = tab;
    state.adminSelectedId = null;
    state.adminRecords = [];
    elements.adminList.replaceChildren();
    elements.adminView.dataset.mobileView = "list";
    document.querySelectorAll("[data-admin-tab]").forEach((button) => {
      const active = button.dataset.adminTab === tab;
      button.classList.toggle("is-active", active);
      button.setAttribute("aria-pressed", String(active));
    });
    elements.adminSearch.value = "";
    elements.adminSearch.closest("label").hidden = tab === "audit";
    byId("admin-status-filter").hidden = tab === "audit";
    byId("admin-status-select").value = "all";
    elements.adminSearch.placeholder = tab === "users" ? "Buscar usuarios" : "Buscar buzones";
    elements.adminCreate.hidden = tab === "audit";
    elements.adminCombinedCreate.hidden = tab === "audit";
    elements.adminCreate.textContent = tab === "users" ? "Crear usuario" : "Crear buzón";
    renderAdminPlaceholder();
    loadAdminRecords();
  }

  const engineProbeButton=byId("mail-engine-probe");
  const engineProbeStatus=byId("mail-engine-probe-status");
  engineProbeButton.addEventListener("click",async ()=>{
    engineProbeButton.disabled=true;
    engineProbeStatus.textContent="Verificando conexión y antivirus con archivos sintéticos…";
    try {
      const report=await apiFetch("/api/admin/mail-engine",{method:"POST",body:JSON.stringify({})});
      const result=report.result;
      engineProbeStatus.textContent=result?.status==="ok"?"Conexión y antivirus verificados."
        :result?.status==="running"?"Diagnóstico en curso."
        :result?.status==="failed"?"Diagnóstico fallido. HTTP: "+[result.health_status,result.clean_status,result.infected_status].join(" / ")
        :"Diagnóstico no disponible.";
      if(result?.completed_at && Number.isSafeInteger(result.completed_at)){
        engineProbeStatus.textContent+=" Última prueba: "+new Date(result.completed_at*1000).toLocaleString()+".";
      }
      if(report.attempted===false){
        engineProbeStatus.textContent+=" Resultado anterior; la nueva prueba está limitada temporalmente.";
      }
      engineProbeStatus.textContent+=report.scanEnabled===true?" Análisis de adjuntos habilitado.":" Análisis de adjuntos deshabilitado.";
    } catch {engineProbeStatus.textContent="No se pudo completar el diagnóstico.";}
    finally {engineProbeButton.disabled=false;}
  });

  const smtpProbeButton=byId("smtp2go-probe"),smtpProbeStatus=byId("smtp2go-probe-status");
  smtpProbeButton.addEventListener("click",async ()=>{
    smtpProbeButton.disabled=true;
    smtpProbeStatus.textContent="Consultando cuota del proveedor…";
    try{
      const report=await apiFetch("/api/admin/smtp2go",{method:"POST",body:JSON.stringify({})});
      if (!report.configured) {
        smtpProbeStatus.textContent = "Falta configurar la credencial SMTP2GO.";
        return;
      }
      const { budget, cycle } = report;
      const policy = budget.individualInternalOnly ? "Las cuentas individuales solo envían dentro de Mail." : "";
      smtpProbeStatus.textContent = [
        report.enabled ? "Transporte SMTP2GO activado." : "Transporte SMTP2GO desactivado.",
        "Dominios configurados en Mail: " + (budget.domains.join(", ") || "ninguno") + ".",
        `Uso del ciclo: ${cycle.used} de ${cycle.maximum}. Reserva: ${budget.reserve}.`,
        `Destinatarios en 24 h: ${budget.dayUsed} de ${budget.dayLimit}. En 31 días: ${budget.monthUsed} de ${budget.monthLimit}.`,
        `Margen estimado de cuota: ${budget.remaining} destinatarios. La cuota no garantiza entrega.`,
        policy
      ].join("\n");
    } catch (error) {
      smtpProbeStatus.textContent = error.status === 429 ? "Espera un minuto para repetir la consulta."
        : "No se pudo verificar la cuota de SMTP2GO. El diagnóstico no envía correo.";
    }
    finally{smtpProbeButton.disabled=false;}
  });

  const imageProbe=byId("image-proxy-probe"),imageProbeStatus=byId("image-proxy-probe-status");
  imageProbe.addEventListener("click",async ()=>{
    imageProbe.disabled=true;
    imageProbeStatus.textContent="Comprobando imagen sintética (sin correos reales)…";
    try{
      const report=await apiFetch("/api/admin/image-proxy",{method:"POST",body:JSON.stringify({})});
      imageProbeStatus.textContent=report.ok?"Proxy verificado · "+report.bytes+" bytes.":"Diagnóstico fallido · HTTP "+report.status+".";
      if(report.checkedAt && Number.isSafeInteger(report.checkedAt)){
        imageProbeStatus.textContent+=" Consulta: "+new Date(report.checkedAt*1000).toLocaleString()+".";
      }
      imageProbeStatus.textContent+=report.proxyEnabled===true
        ?" Proxy para correos habilitado."
        :" Solo diagnóstico; proxy para correos deshabilitado.";
      if(Number.isSafeInteger(report.approvedHostCount)){
        imageProbeStatus.textContent+=" Dominios configurados en Worker: "+report.approvedHostCount+".";
      }
    }catch{imageProbeStatus.textContent="No se pudo comprobar el proxy.";}
    finally{imageProbe.disabled=false;}
  });

  function showAdmin() {
    if (!state.session || state.session.user.globalRole !== "admin") return;
    elements.messageColumn.hidden = true;
    elements.reader.hidden = true;
    elements.adminView.hidden = false;
    setMobileView("list");
    elements.adminView.dataset.mobileView = "list";
    elements.skipLink.href = "#admin-title";
    state.section = "admin";
    setAdminTab(state.adminTab || "users");
    requestAnimationFrame(() => elements.adminTitle.focus());
  }

  function closeAdmin() {
    elements.adminView.hidden = true;
    elements.messageColumn.hidden = false;
    elements.reader.hidden = false;
    elements.skipLink.href = "#message-reader";
    state.section = "mail";
    setMobileView("list");
    requestAnimationFrame(() => elements.folderTitle.focus());
  }

  function statusPill(status) {
    const normalized = ["active", "pending", "failed", "disabled"].includes(status) ? status : "disabled";
    return createElement("span", `status-pill is-${normalized}`, mailboxStatusLabel(normalized));
  }

  function renderAdminPlaceholder() {
    const section = createElement("div", "admin-placeholder");
    const symbol = createElement("div", "placeholder-symbol");
    symbol.append(createIcon("mail"));
    append(section, symbol, createElement("h2", null, "Selecciona un recurso"),
      createElement("p", null, "Consulta estado, permisos y acciones auditadas."));
    elements.adminDetail.replaceChildren(section);
  }

  function adminRecordTitle(record) {
    if (state.adminTab === "users") return record.display_name || record.login;
    if (state.adminTab === "mailboxes") return record.address;
    return record.action;
  }

  function renderAdminRecords() {
    elements.adminList.replaceChildren();
    const status = byId("admin-status-select").value;
    const visible = state.adminRecords.filter(record => state.adminTab === "audit" || status === "all" || record.status === status);
    elements.adminListStatus.textContent = `${visible.length} de ${state.adminRecords.length} registros`;
    if (!visible.length) {
      const empty = createElement("div", "empty-state");
      append(empty, createElement("h2", null, "Sin resultados"), createElement("p", null, "No hay registros para mostrar."));
      elements.adminList.append(empty);
      return;
    }
    for (const record of visible) {
      const button = createElement("button", `admin-record${record.id === state.adminSelectedId ? " is-selected" : ""}`);
      button.type = "button";
      const primary = createElement("span", "admin-record-primary");
      primary.append(createElement("strong", null, adminRecordTitle(record)));
      if (state.adminTab !== "audit") primary.append(statusPill(record.status || record.routing_status));
      const meta = createElement("span", "admin-record-meta");
      if (state.adminTab === "users") {
        append(meta, createElement("span", null, record.email), createElement("span", null, record.global_role));
      } else if (state.adminTab === "mailboxes") {
        append(meta, createElement("span", null, `${record.member_count || 0} miembros`), createElement("span", null, `${record.message_count || 0} mensajes`));
      } else {
        append(meta, createElement("span", null, record.actor_login || "Sistema"), createElement("time", null, formatShortDate(record.created_at)));
      }
      append(button, primary, meta);
      button.addEventListener("click", () => selectAdminRecord(record.id));
      const item = createElement("div", "admin-list-item");
      item.append(button);
      if (canDeleteRecord(record, state.adminTab)) {
        const remove = detailButton("Eliminar", () => openDeleteDialog(record, state.adminTab), true);
        remove.classList.add("admin-quick-delete");
        remove.setAttribute("aria-label", `Eliminar ${state.adminTab === "users" ? record.login : record.address}`);
        item.append(remove);
      }
      elements.adminList.append(item);
    }
  }

  let adminLoadSequence = 0;
  async function loadAdminRecords() {
    const sequence = ++adminLoadSequence;
    const tab = state.adminTab;
    elements.adminListStatus.textContent = "Cargando…";
    elements.adminList.setAttribute("aria-busy", "true");
    try {
      const query = elements.adminSearch.value.trim();
      const path = tab === "users"
        ? `/api/admin/users?q=${encodeURIComponent(query)}`
        : tab === "mailboxes"
          ? `/api/admin/mailboxes?q=${encodeURIComponent(query)}`
          : "/api/admin/audit?limit=100";
      const payload = await apiFetch(path);
      if (sequence !== adminLoadSequence || tab !== state.adminTab) return;
      state.adminRecords = tab === "users"
        ? payload.users || []
        : tab === "mailboxes" ? payload.mailboxes || [] : payload.audit || [];
      renderAdminRecords();
      const summaryNode = document.getElementById("hosting-admin-summary");
      if (summaryNode) {
        try {
          const {summary,services} = await apiFetch("/api/admin/summary");
          if (sequence !== adminLoadSequence) return;
          summaryNode.replaceChildren();
          for (const [label,value] of [["Usuarios activos",summary.activeUsers],["Buzones activos",summary.activeMailboxes],["Deshabilitados",summary.disabledUsers+summary.disabledMailboxes],["Mensajes históricos",summary.archivedMessages]]) summaryNode.append(detailStat(label, value));
          const report = byId("service-usage");
          report.replaceChildren();
          if (services) {
            const ai = services.aiEnabled ? "habilitado" : services.aiBinding ? "vinculado, en pausa" : "sin vincular";
            const smtp = services.smtpSelected ? "seleccionado" : "desactivado";
            report.append(
              createElement("p","field-help",`Workers AI · ${ai}. Hoy se registran ${summary.aiToday} de ${services.aiDayLimit} intentos UTC en Mail, con un máximo de ${services.aiUserLimit} por cuenta. La cuota de Cloudflare es compartida.`),
              createElement("p","field-help",`SMTP2GO · ${smtp}, ${services.smtpCredential ? "con" : "sin"} credencial. Destinatarios reservados por Mail en 24 h · ${summary.smtpRecipients24h}.`),
              createElement("p","field-help",`Cloudflare Email · ${services.cloudflareBinding ? "vinculado" : "sin vincular"}. Las cuentas de registro abierto solo envían dentro de RelNets. Estos indicadores no confirman entrega.`));
          }
        } catch (_) { if (sequence === adminLoadSequence) { byId("service-usage").replaceChildren(); summaryNode.textContent = "Resumen no disponible"; } }
      }
    } catch (error) {
      if (sequence !== adminLoadSequence) return;
      elements.adminList.replaceChildren();
      elements.adminListStatus.textContent = friendlyError(error, "No pudimos cargar la administración.");
    } finally {
      if (sequence === adminLoadSequence) elements.adminList.setAttribute("aria-busy", "false");
    }
  }

  function detailStat(label, value) {
    const card = createElement("div", "admin-stat");
    append(card, createElement("span", null, label), createElement("strong", null, value));
    return card;
  }

  function detailButton(label, action, danger) {
    const button = createElement("button", danger ? "secondary-button danger-text" : "secondary-button", label);
    button.type = "button";
    button.addEventListener("click", action);
    return button;
  }

  async function adminMutation(path, method, body, confirmation) {
    if (confirmation && !window.confirm(confirmation)) return null;
    const result = await apiFetch(path, {
      method,
      body: JSON.stringify(body || {})
    });
    await loadAdminRecords();
    if (method !== "DELETE" && state.adminSelectedId && state.adminRecords.some(item => item.id === state.adminSelectedId)) selectAdminRecord(state.adminSelectedId);
    return result;
  }

  function canDeleteRecord(record, tab) {
    return record.status === "disabled" && (tab === "users" || (tab === "mailboxes" && record.routing_status === "disabled" && record.routing_mode === "catch_all" && !record.external_rule_id));
  }
  let deleteTarget = null;
  function openDeleteDialog(record, tab) {
    if (!canDeleteRecord(record, tab)) return;
    const name = tab === "users" ? record.login : record.address;
    deleteTarget = {id:record.id,tab,name};
    byId("delete-title").textContent = tab === "users" ? "Eliminar usuario" : "Eliminar buzón";
    byId("delete-description").textContent = tab === "users" ? "Se eliminarán las credenciales y membresías. Los buzones activos deben conservar un propietario." : "Se eliminará el buzón. Su correo histórico se conservará separado y no se transferirá a un nuevo buzón.";
    byId("delete-label").textContent = `Escribe ${name} para confirmar`;
    byId("delete-confirmation").value = "";
    byId("delete-error").hidden = true;
    byId("delete-submit").disabled = true;
    byId("delete-form").setAttribute("aria-busy", "false");
    byId("delete-dialog").showModal();
    byId("delete-confirmation").focus();
  }
  byId("delete-confirmation").addEventListener("input", () => { byId("delete-submit").disabled = !deleteTarget || byId("delete-confirmation").value !== deleteTarget.name; });
  byId("delete-cancel").addEventListener("click", () => byId("delete-dialog").close());
  byId("delete-dialog").addEventListener("cancel", event => { if (byId("delete-form").getAttribute("aria-busy") === "true") event.preventDefault(); });
  byId("delete-dialog").addEventListener("close", () => { deleteTarget = null; });
  byId("delete-form").addEventListener("submit", async event => {
    event.preventDefault();
    const target = deleteTarget;
    if (!target || byId("delete-confirmation").value !== target.name || byId("delete-form").getAttribute("aria-busy") === "true") return;
    setFormBusy(byId("delete-form"), true);
    try {
      const result = await adminMutation(`/api/admin/${target.tab}/${target.id}`, "DELETE", {confirmation:target.name});
      byId("delete-dialog").close();
      state.adminSelectedId = null; renderAdminPlaceholder(); elements.adminView.dataset.mobileView = "list"; renderAdminRecords();
      showToast(target.tab === "users" ? "Usuario eliminado." : `Buzón eliminado. ${result.archivedMessages || 0} mensajes conservados.`);
      byId("admin-status-select").focus();
    } catch (error) { byId("delete-error").textContent = friendlyError(error, "No se pudo eliminar el recurso."); byId("delete-error").hidden = false; }
    finally { setFormBusy(byId("delete-form"), false); byId("delete-submit").disabled = !deleteTarget || byId("delete-confirmation").value !== deleteTarget.name; }
  });

  function showSensitive(title, value, help) {
    elements.sensitiveTitle.textContent = title;
    elements.sensitiveHelp.textContent = help || "Cópialo y entrégalo por un canal seguro.";
    elements.sensitiveValue.textContent = String(value || "");
    elements.sensitiveDialog.showModal();
    requestAnimationFrame(() => elements.sensitiveCopy.focus());
  }

  function renderUserDetail(record) {
    const detail = createElement("article", "admin-detail");
    const mobileBack = createElement("button", "text-button mobile-only", "← Usuarios");
    mobileBack.type = "button";
    mobileBack.addEventListener("click", () => { elements.adminView.dataset.mobileView = "list"; });
    const heading = createElement("header", "admin-detail-heading");
    const copy = createElement("div");
    const title = createElement("h2", null, record.display_name || record.login);
    title.tabIndex = -1;
    append(copy, title, createElement("p", null, `${record.login} · ${record.email}`));
    append(heading, copy, statusPill(record.status));
    const facts = createElement("section", "admin-detail-section");
    const grid = createElement("div", "admin-detail-grid");
    append(grid,
      detailStat("Rol global", record.global_role),
      detailStat("Buzones", record.mailbox_count || 0),
      detailStat("Sesiones activas", record.active_sessions || 0),
      detailStat("Último acceso", record.last_login_at ? formatFullDate(record.last_login_at) : "Nunca")
    );
    append(facts, createElement("h3", null, "Estado"), grid);

    const permissions = createElement("section", "admin-detail-section");
    const roleLabel = createElement("label", "auth-field");
    roleLabel.append(createElement("span", null, "Rol global"));
    const roleSelect = document.createElement("select");
    for (const role of ["user", "admin"]) {
      const option = new Option(role === "admin" ? "Administrador" : "Usuario", role);
      option.selected = role === record.global_role;
      roleSelect.append(option);
    }
    roleLabel.append(roleSelect);
    const saveRole = detailButton("Guardar rol", async () => {
      try {
        await adminMutation(`/api/admin/users/${record.id}`, "PATCH", { globalRole: roleSelect.value });
        showToast("Rol actualizado.");
      } catch (error) { showToast(friendlyError(error, "No pudimos cambiar el rol."), true); }
    });
    append(permissions, createElement("h3", null, "Permisos globales"), roleLabel, saveRole);

    const actions = createElement("section", "admin-detail-section");
    const row = createElement("div", "admin-action-row");
    row.append(
      detailButton("Nuevo enlace de configuración", async () => {
        try {
          const result = await adminMutation(`/api/admin/users/${record.id}/setup-link`, "POST", {});
          if (result) showSensitive("Enlace de configuración", result.setupLink, `Vence: ${formatFullDate(result.setupExpiresAt)}`);
        } catch (error) { showToast(friendlyError(error, "No pudimos generar el enlace."), true); }
      }),
      detailButton("Nuevos códigos de recuperación", async () => {
        try {
          const result = await adminMutation(`/api/admin/users/${record.id}/recovery-codes`, "POST", {}, "¿Invalidar los códigos anteriores y generar nuevos?");
          if (result) showSensitive("Códigos de recuperación", (result.codes || []).join("\n"), "Cada código funciona una sola vez. Entrégalos por un canal seguro.");
        } catch (error) { showToast(friendlyError(error, "No pudimos generar los códigos."), true); }
      }),
      detailButton("Revocar sesiones", async () => {
        try {
          const result = await adminMutation(`/api/admin/users/${record.id}/sessions/revoke`, "POST", {}, "¿Revocar todas las sesiones de este usuario?");
          if (result) showToast(`${result.revoked || 0} sesiones revocadas.`);
        } catch (error) { showToast(friendlyError(error, "No pudimos revocar las sesiones."), true); }
      }),
      detailButton(record.status === "disabled" ? "Reactivar usuario" : "Desactivar usuario", async () => {
        const next = record.status === "disabled" ? "active" : "disabled";
        try {
          const result = await adminMutation(`/api/admin/users/${record.id}`, "PATCH", { status: next },
            next === "disabled" ? `¿Desactivar a ${record.login} y revocar sus sesiones?` : null);
          if (result) showToast(next === "disabled" ? "Usuario desactivado." : "Usuario reactivado.");
        } catch (error) { showToast(friendlyError(error, "No pudimos cambiar el estado."), true); }
      }, record.status !== "disabled")
    );
    if (canDeleteRecord(record, "users")) row.append(detailButton("Eliminar usuario", () => openDeleteDialog(record, "users"), true));
    append(actions, createElement("h3", null, "Acciones sensibles"), row);
    append(detail, mobileBack, heading, facts, permissions, actions);
    elements.adminDetail.replaceChildren(detail);
    requestAnimationFrame(() => title.focus());
  }

  async function renderMailboxDetail(record) {
    const detail = createElement("article", "admin-detail");
    const mobileBack = createElement("button", "text-button mobile-only", "← Buzones");
    mobileBack.type = "button";
    mobileBack.addEventListener("click", () => { elements.adminView.dataset.mobileView = "list"; });
    const heading = createElement("header", "admin-detail-heading");
    const copy = createElement("div");
    const title = createElement("h2", null, record.address);
    title.tabIndex = -1;
    append(copy, title, createElement("p", null, `${record.routing_mode || "catch_all"} · ${record.routing_status || "pending"}`));
    append(heading, copy, statusPill(record.status));

    const metrics = createElement("section", "admin-detail-section");
    const grid = createElement("div", "admin-detail-grid");
    append(grid,
      detailStat("Miembros", record.member_count || 0),
      detailStat("Mensajes", record.message_count || 0),
      detailStat("Espacio aproximado", formatBytes(record.approximate_bytes || 0)),
      detailStat("Intentos de routing", record.attempt_count || 0)
    );
    append(metrics, createElement("h3", null, "Uso y aprovisionamiento"), grid);
    if (record.last_error) {
      const error = createElement("p", "form-error", record.last_error);
      error.hidden = false;
      metrics.append(error);
    }

    const membershipSection = createElement("section", "admin-detail-section");
    membershipSection.append(createElement("h3", null, "Asignar o cambiar membresía"));
    const membershipForm = createElement("form", "membership-form");
    const userSelect = document.createElement("select");
    userSelect.setAttribute("aria-label", "Usuario");
    const roleSelect = document.createElement("select");
    roleSelect.setAttribute("aria-label", "Rol del buzón");
    for (const role of ["owner", "member", "readonly"]) {
      roleSelect.append(new Option(mailboxRoleLabel(role), role));
    }
    const assign = createElement("button", "secondary-button", "Asignar");
    assign.type = "submit";
    membershipForm.append(userSelect, roleSelect, assign);
    membershipSection.append(membershipForm);
    try {
      const users = await apiFetch("/api/admin/users");
      for (const user of users.users || []) {
        if (user.status === "disabled") continue;
        userSelect.append(new Option(`${user.display_name || user.login} · ${user.login}`, user.id));
      }
    } catch (_error) {
      assign.disabled = true;
    }
    membershipForm.addEventListener("submit", async (event) => {
      event.preventDefault();
      if (!userSelect.value) return;
      try {
        await adminMutation(`/api/admin/mailboxes/${record.id}/members/${userSelect.value}`, "PUT", { role: roleSelect.value });
        showToast("Membresía actualizada.");
      } catch (error) { showToast(friendlyError(error, "No pudimos asignar la membresía."), true); }
    });

    const actions = createElement("section", "admin-detail-section");
    const row = createElement("div", "admin-action-row");
    row.append(
      detailButton(record.plus_addressing ? "Desactivar plus addressing" : "Activar plus addressing", async () => {
        try {
          await adminMutation(`/api/admin/mailboxes/${record.id}`, "PATCH", { plusAddressing: !Boolean(record.plus_addressing) });
          showToast("Configuración de alias actualizada.");
        } catch (error) { showToast(friendlyError(error, "No pudimos actualizar el buzón."), true); }
      }),
      detailButton(record.status === "disabled" ? "Activar buzón" : "Desactivar buzón", async () => {
        const next = record.status === "disabled" ? "active" : "disabled";
        try {
          await adminMutation(`/api/admin/mailboxes/${record.id}`, "PATCH", { status: next },
            next === "disabled" ? `¿Desactivar ${record.address}? Dejará de recibir y enviar inmediatamente.` : null);
          showToast(next === "disabled" ? "Buzón desactivado." : "Aprovisionamiento iniciado.");
        } catch (error) { showToast(friendlyError(error, "No pudimos cambiar el estado."), true); }
      }, record.status !== "disabled")
    );
    if (["failed", "pending"].includes(record.routing_status)) {
      row.append(detailButton("Reintentar aprovisionamiento", async () => {
        try {
          const result = await adminMutation(`/api/admin/mailboxes/${record.id}/provisioning/retry`, "POST", {});
          showToast(result && result.provisioning.status === "active" ? "Buzón aprovisionado." : "El aprovisionamiento sigue con error.", result && result.provisioning.status !== "active");
        } catch (error) { showToast(friendlyError(error, "No pudimos reintentar."), true); }
      }));
    }
    if (canDeleteRecord(record, "mailboxes")) row.append(detailButton("Eliminar buzón", () => openDeleteDialog(record, "mailboxes"), true));
    append(actions, createElement("h3", null, "Configuración"), row);
    append(detail, mobileBack, heading, metrics, membershipSection, actions);
    if (state.adminTab !== "mailboxes" || state.adminSelectedId !== record.id) return;
    elements.adminDetail.replaceChildren(detail);
    requestAnimationFrame(() => title.focus());
  }

  function renderAuditDetail(record) {
    const detail = createElement("article", "admin-detail");
    const heading = createElement("header", "admin-detail-heading");
    const copy = createElement("div");
    const title = createElement("h2", null, record.action);
    title.tabIndex = -1;
    append(copy, title, createElement("p", null, formatFullDate(record.created_at)));
    heading.append(copy);
    const facts = createElement("section", "admin-detail-section");
    const grid = createElement("div", "admin-detail-grid");
    append(grid,
      detailStat("Actor", record.actor_login || "Sistema"),
      detailStat("Recurso", `${record.resource_type}${record.resource_id ? ` · ${record.resource_id}` : ""}`)
    );
    append(facts, createElement("h3", null, "Evento"), grid);
    const metadata = createElement("pre", "sensitive-value");
    try { metadata.textContent = JSON.stringify(JSON.parse(record.metadata_json || "{}"), null, 2); }
    catch (_error) { metadata.textContent = "{}"; }
    append(detail, heading, facts, metadata);
    elements.adminDetail.replaceChildren(detail);
    requestAnimationFrame(() => title.focus());
  }

  function selectAdminRecord(id) {
    const record = state.adminRecords.find((item) => item.id === id);
    if (!record) return;
    state.adminSelectedId = id;
    renderAdminRecords();
    elements.adminView.dataset.mobileView = "detail";
    if (state.adminTab === "users") renderUserDetail(record);
    else if (state.adminTab === "mailboxes") renderMailboxDetail(record);
    else renderAuditDetail(record);
  }

  function adminField(labelText, name, type, options) {
    const label = createElement("label", "auth-field");
    label.append(createElement("span", null, labelText));
    let control;
    if (type === "select") {
      control = document.createElement("select");
      for (const option of options || []) control.append(new Option(option.label, option.value));
    } else {
      control = document.createElement("input");
      control.type = type || "text";
      if (type === "email") control.autocomplete = "email";
    }
    control.name = name;
    control.required = true;
    label.append(control);
    return label;
  }

  async function openAdminDialog(mode) {
    if (mode !== "user") {
      try {
        const config = await apiFetch("/api/auth/config");
        const domains = Array.isArray(config?.mailDomains)
          ? [...new Set(config.mailDomains.filter((domain) => typeof domain === "string" && /^[a-z0-9.-]+$/i.test(domain) && domain.includes(".")))]
          : [];
        if (!domains.length) throw new Error("No mail domains configured");
        state.mailDomains = domains;
      } catch (error) {
        showToast(friendlyError(error, "No pudimos consultar los dominios disponibles. Intenta nuevamente."), true);
        return;
      }
    }
    state.adminDialogMode = mode;
    state.adminDialogRequestId = uniqueId();
    elements.adminDialogContent.replaceChildren();
    elements.adminDialogError.hidden = true;
    const userFields = () => [
      adminField("Usuario", "login", "text"),
      adminField("Correo de recuperación", "email", "email"),
      adminField("Nombre visible", "displayName", "text"),
      adminField("Rol global", "globalRole", "select", [
        { label: "Usuario", value: "user" }, { label: "Administrador", value: "admin" }
      ])
    ];
    if (mode === "user") {
      elements.adminDialogTitle.textContent = "Crear usuario";
      elements.adminDialogContent.append(...userFields());
    } else if (mode === "mailbox") {
      elements.adminDialogTitle.textContent = "Crear buzón";
      elements.adminDialogContent.append(
        adminField("Nombre del buzón (antes de @)", "localPart", "text"),
        adminField("Dominio de correo", "domain", "select",
          state.mailDomains.map((domain) => ({ label: `@${domain}`, value: domain }))),
        adminField("Subdirecciones (+alias)", "plusAddressing", "select", [
          { label: "Habilitado", value: "true" }, { label: "Deshabilitado", value: "false" }
        ])
      );
    } else {
      elements.adminDialogTitle.textContent = "Crear usuario y buzón";
      const access = adminField("Acceso", "loginMode", "select", [
        { label: "Dirección del nuevo buzón", value: "mailbox" },
        { label: "Usuario independiente", value: "legacy" }
      ]);
      const [login, email, name, role] = userFields();
      const modeSelect = access.querySelector("select");
      modeSelect.addEventListener("change", () => {
        if (modeSelect.value === "legacy") name.before(login, email, role);
        else for (const field of [login, email, role]) field.remove();
      });
      elements.adminDialogContent.append(
        access, name,
        adminField("Nombre del buzón (antes de @)", "localPart", "text"),
        adminField("Dominio de correo", "domain", "select",
          state.mailDomains.map((domain) => ({ label: `@${domain}`, value: domain }))),
        adminField("Subdirecciones (+alias)", "plusAddressing", "select", [
          { label: "Habilitado", value: "true" }, { label: "Deshabilitado", value: "false" }
        ])
      );
    }
    elements.adminDialog.showModal();
    requestAnimationFrame(() => elements.adminDialogContent.querySelector("input, select").focus());
  }

  async function submitAdminDialog(event) {
    event.preventDefault();
    elements.adminDialogError.hidden = true;
    const data = Object.fromEntries(new FormData(elements.adminDialogForm));
    if ("plusAddressing" in data) data.plusAddressing = data.plusAddressing === "true";
    const mode = state.adminDialogMode;
    const path = mode === "user" ? "/api/admin/users" : mode === "mailbox"
      ? "/api/admin/mailboxes" : "/api/admin/users-with-mailbox";
    setFormBusy(elements.adminDialogForm, true);
    try {
      const result = await apiFetch(path, {
        method: "POST",
        headers: mode === "combined" ? { "idempotency-key": state.adminDialogRequestId } : {},
        body: JSON.stringify(data)
      });
      elements.adminDialog.close();
      await loadAdminRecords();
      if (result.setupLink) {
        showSensitive("Enlace de configuración", result.setupLink,
          result.setupExpiresAt ? `Vence: ${formatFullDate(result.setupExpiresAt)}` : "Entrégalo por un canal seguro.");
      }
      if (result.provisioning && result.provisioning.status === "failed") {
        showToast("Los registros se crearon, pero el aprovisionamiento falló. Puedes reintentarlo.", true);
      } else {
        showToast(mode === "user" ? "Usuario creado." : mode === "mailbox" ? "Buzón creado." : "Usuario y buzón creados.");
      }
    } catch (error) {
      elements.adminDialogError.textContent = friendlyError(error, "No pudimos crear el recurso.");
      elements.adminDialogError.hidden = false;
    } finally {
      setFormBusy(elements.adminDialogForm, false);
    }
  }

  document.querySelectorAll("[data-folder]").forEach((button) => {
    button.addEventListener("click", () => switchFolder(button.dataset.folder));
  });
  elements.loginForm.addEventListener("submit", submitLogin);
  elements.setupForm.addEventListener("submit", submitSetup);
  elements.recoveryForm.addEventListener("submit", submitRecovery);
  elements.requiredPasswordForm.addEventListener("submit", submitRequiredPassword);
  elements.showRecovery.addEventListener("click", () => {
    setAuthMessage("");
    byId("recovery-domain").value = byId("login-domain").value;
    elements.recoveryIdentifier.value = elements.loginIdentifier.value;
    setAuthPanel("recovery", "Recuperar acceso", "Usa uno de los códigos que guardaste al crear tu cuenta o que te entregó el administrador.");
  });
  elements.authBackLogin.addEventListener("click", () => showLogin(""));
  elements.setupBackLogin.addEventListener("click", () => {
    state.setupToken = null;
    showLogin("");
  });
  elements.requiredLogout.addEventListener("click", () => logout(false));
  elements.mailboxSelect.addEventListener("change", () => {
    clearBulk();
    state.activeMailboxId = elements.mailboxSelect.value || null;
    if (state.activeMailboxId) sessionStorage.setItem("relead.activeMailboxId", state.activeMailboxId);
    state.messages = [];
    state.selectedId = null;
    state.selectedMessage = null;
    state.counts = { inbox: null, sent: null, trash: null, spam: null, archive:null, starred:null };
    renderCounts();
    updateMailboxUi();
    showReaderPlaceholder();
    loadMessages();
  });
  elements.adminButton.addEventListener("click", showAdmin);
  elements.adminBack.addEventListener("click", closeAdmin);
  elements.changePasswordButton.addEventListener("click", openPasswordDialog);
  elements.logoutButton.addEventListener("click", () => logout(false));
  elements.logoutAllButton.addEventListener("click", () => logout(true));
  elements.passwordForm.addEventListener("submit", submitPasswordDialog);
  elements.passwordDialogClose.addEventListener("click", () => elements.passwordDialog.close());
  elements.passwordCancel.addEventListener("click", () => elements.passwordDialog.close());
  elements.passwordDialog.addEventListener("close", () => {
    elements.passwordForm.reset();
    elements.passwordError.hidden = true;
  });
  document.querySelectorAll("[data-admin-tab]").forEach((button) => {
    button.addEventListener("click", () => setAdminTab(button.dataset.adminTab));
  });
  elements.adminSearch.addEventListener("input", () => {
    window.clearTimeout(state.adminSearchTimer);
    state.adminSearchTimer = window.setTimeout(loadAdminRecords, 300);
  });
  elements.adminCreate.addEventListener("click", () => openAdminDialog(state.adminTab === "mailboxes" ? "mailbox" : "user"));
  elements.adminCombinedCreate.addEventListener("click", () => openAdminDialog("combined"));
  elements.adminDialogForm.addEventListener("submit", submitAdminDialog);
  elements.adminDialogClose.addEventListener("click", () => elements.adminDialog.close());
  elements.adminDialogCancel.addEventListener("click", () => elements.adminDialog.close());
  elements.adminDialog.addEventListener("close", () => {
    elements.adminDialogForm.reset();
    elements.adminDialogContent.replaceChildren();
    elements.adminDialogError.hidden = true;
    state.adminDialogMode = null;
  });
  const closeSensitive = () => {
    elements.sensitiveDialog.close();
    elements.sensitiveValue.textContent = "";
  };
  elements.sensitiveClose.addEventListener("click", closeSensitive);
  elements.sensitiveDone.addEventListener("click", closeSensitive);
  elements.sensitiveCopy.addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(elements.sensitiveValue.textContent || "");
      showToast("Copiado al portapapeles.");
    } catch (_error) {
      showToast("No pudimos copiarlo automáticamente; selecciónalo de forma manual.", true);
    }
  });
  elements.composeButton.addEventListener("click", () => openComposer());
  elements.placeholderCompose.addEventListener("click", () => openComposer());
  elements.composerClose.addEventListener("click", () => finishDraft());
  elements.discard.addEventListener("click", () => finishDraft(true));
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
    event.preventDefault();
    finishDraft();
  });
  elements.dialog.addEventListener("close", () => {
    if (elements.dialog.open) return;
    const returnFocus = state.returnFocus;
    clearComposer();
    state.returnFocus = null;
    if (returnFocus && returnFocus.isConnected) returnFocus.focus();
  });
  const filterDialog = byId("filter-dialog");
  byId("filter-open").onclick = () => {
    byId("filter-form").reset();
    byId("filter-error").textContent = "";
    filterDialog.showModal();
  };
  filterDialog.onclose = () => byId("filter-form").reset();
  byId("filter-close").onclick = () => filterDialog.close();
  byId("filter-form").onsubmit = event => {
    event.preventDefault();
    const from = byId("filter-from").value, until = byId("filter-until").value;
    const recipient = byId("filter-to").value.trim();
    const term = [recipient && "para:"+recipient, from && "desde:"+from, until && "antes:"+until,
      byId("filter-state").value, byId("filter-files").checked && "con:adjuntos"].filter(Boolean).join(" ");
    if (from && until && from>=until) return byId("filter-error").textContent = "La segunda fecha debe ser posterior al inicio.";
    if (term.length>100) return byId("filter-error").textContent = "Acorta el destinatario o usa menos filtros.";
    elements.search.value = term;
    elements.search.dispatchEvent(new Event("input"));
    filterDialog.close();
  };
  elements.search.addEventListener("input", () => {
    window.clearTimeout(state.searchTimer);
    state.searchTimer = window.setTimeout(() => {
      clearBulk();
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
  });
  elements.loadMore.addEventListener("click", () => loadMessages({ append: true }));
  elements.menuButton.addEventListener("click", openNavigation);
  byId("admin-menu-button").addEventListener("click", openNavigation);
  byId("desktop-collapse").addEventListener("click", () => { elements.shell.dataset.navCollapsed = "true"; syncResponsivePanels(); requestAnimationFrame(() => (state.section === "admin" ? byId("admin-menu-button") : elements.menuButton).focus()); });
  byId("admin-status-select").addEventListener("change", () => { state.adminSelectedId = null; renderAdminPlaceholder(); elements.adminView.dataset.mobileView = "list"; renderAdminRecords(); });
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
  window.addEventListener("hashchange", () => {
    const token = setupTokenFromLocation();
    if (token) showSetup(token);
  });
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
  renderCounts();
  bootstrap();
}());
