
(() => {
  const BRAND = "Mail RelNets";
  const MARK = "/brand/relnets-mark.png";
  let domains = ["relnets.com"];
  const nativeFetch = window.fetch.bind(window);

  function setText(el, value) {
    if (el && el.textContent !== value) el.textContent = value;
  }

  function brandUi() {
    if (!document.title || /Relead Mail/.test(document.title)) document.title = BRAND;
    document.querySelectorAll(".brand-mark img, .placeholder-symbol img").forEach((img) => {
      if (img.getAttribute("src") !== MARK) img.setAttribute("src", MARK);
      if (img.getAttribute("alt") !== "RelNets") img.setAttribute("alt", "RelNets");
    });
    document.querySelectorAll(".brand-name").forEach((el) => setText(el, BRAND));
    document.querySelectorAll(".brand-subtitle").forEach((el) => setText(el, "Correo profesional"));
    document.querySelectorAll(".eyebrow").forEach((el) => {
      if (/relead mail/i.test(el.textContent || "")) setText(el, BRAND.toUpperCase());
    });
  }

  function optionLabel(option) {
    const parts = String(option.textContent || "").split(" · ");
    return { address: parts[0] || "Buzón", role: parts[1] || "", status: parts[2] || "" };
  }

  function closePicker(root) {
    if (!root) return;
    root.classList.remove("is-open");
    root.querySelector(".rn-mailbox-trigger")?.setAttribute("aria-expanded", "false");
    document.documentElement.classList.remove("rn-picker-open");
  }

  function ensureMailboxPicker() {
    const select = document.getElementById("mailbox-select");
    if (!select || select.dataset.rnEnhanced === "true") return;

    const shell = document.createElement("div");
    shell.className = "rn-mailbox-picker";
    const trigger = document.createElement("button");
    trigger.type = "button";
    trigger.className = "rn-mailbox-trigger";
    trigger.setAttribute("aria-haspopup", "listbox");
    trigger.setAttribute("aria-expanded", "false");

    const panel = document.createElement("div");
    panel.className = "rn-mailbox-panel";
    panel.setAttribute("role", "listbox");
    panel.setAttribute("aria-label", "Seleccionar buzón");

    const backdrop = document.createElement("button");
    backdrop.type = "button";
    backdrop.className = "rn-mailbox-backdrop";
    backdrop.setAttribute("aria-label", "Cerrar selector de buzón");

    function syncTrigger() {
      const selected = select.options[select.selectedIndex];
      const info = selected ? optionLabel(selected) : { address: "Selecciona un buzón", role: "", status: "" };
      trigger.replaceChildren();
      const address = document.createElement("span");
      address.className = "rn-mailbox-trigger-address";
      address.textContent = info.address;
      const meta = document.createElement("span");
      meta.className = "rn-mailbox-trigger-meta";
      meta.textContent = [info.role, info.status].filter(Boolean).join(" · ");
      const caret = document.createElement("span");
      caret.className = "rn-mailbox-caret";
      caret.textContent = "⌄";
      const copy = document.createElement("span");
      copy.className = "rn-mailbox-trigger-copy";
      copy.append(address, meta);
      trigger.append(copy, caret);
    }

    function renderOptions() {
      panel.replaceChildren();
      Array.from(select.options).forEach((option) => {
        const info = optionLabel(option);
        const button = document.createElement("button");
        button.type = "button";
        button.className = "rn-mailbox-option";
        button.dataset.value = option.value;
        button.setAttribute("role", "option");
        button.setAttribute("aria-selected", String(option.value === select.value));

        const domain = info.address.includes("@") ? info.address.split("@").pop() : "";
        const top = document.createElement("span");
        top.className = "rn-mailbox-option-top";
        const addr = document.createElement("strong");
        addr.textContent = info.address;
        const badge = document.createElement("span");
        badge.className = "rn-domain-badge";
        badge.textContent = domain;
        top.append(addr, badge);

        const meta = document.createElement("span");
        meta.className = "rn-mailbox-option-meta";
        meta.textContent = [info.role, info.status].filter(Boolean).join(" · ");
        button.append(top, meta);

        button.addEventListener("click", () => {
          if (select.value !== option.value) {
            select.value = option.value;
            select.dispatchEvent(new Event("change", { bubbles: true }));
          }
          panel.querySelectorAll(".rn-mailbox-option").forEach((item) =>
            item.setAttribute("aria-selected", String(item.dataset.value === select.value))
          );
          syncTrigger();
          closePicker(shell);
        });
        panel.append(button);
      });
      syncTrigger();
    }

    trigger.addEventListener("click", () => {
      const opening = !shell.classList.contains("is-open");
      if (opening) {
        renderOptions();
        shell.classList.add("is-open");
        trigger.setAttribute("aria-expanded", "true");
        document.documentElement.classList.add("rn-picker-open");
        requestAnimationFrame(() => {
          panel.querySelector('[aria-selected="true"]')?.focus();
        });
      } else {
        closePicker(shell);
      }
    });

    backdrop.addEventListener("click", () => closePicker(shell));
    select.addEventListener("change", () => {
      syncTrigger();
      renderOptions();
    });
    new MutationObserver(renderOptions).observe(select, { childList: true, subtree: true });

    select.classList.add("rn-native-mailbox-select");
    select.dataset.rnEnhanced = "true";
    select.insertAdjacentElement("afterend", shell);
    shell.append(trigger, backdrop, panel);
    renderOptions();
  }

  function ensureDomainField() {
    document.querySelectorAll('input[name="localPart"]').forEach((input) => {
      const form = input.closest("form");
      if (!form || form.querySelector('select[name="domain"]')) return;
      const host = input.closest(".field") || input.parentElement;
      if (!host) return;

      const wrapper = document.createElement("div");
      wrapper.className = "field rn-domain-field";
      const label = document.createElement("label");
      label.textContent = "Dominio";
      const select = document.createElement("select");
      select.name = "domain";
      select.required = true;
      domains.forEach((domain) => select.append(new Option(`@${domain}`, domain)));
      wrapper.append(label, select);
      host.insertAdjacentElement("afterend", wrapper);
    });
  }

  function enhanceAdminPayload(input, init) {
    try {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input?.url || "";
      const method = String(init?.method || (typeof input !== "string" && !(input instanceof URL) ? input?.method : "GET") || "GET").toUpperCase();
      const target = method === "POST" && (url.includes("/api/admin/mailboxes") || url.includes("/api/admin/users-with-mailbox"));
      if (!target || typeof init?.body !== "string") return init;

      const headers = new Headers(init.headers || (typeof input !== "string" && !(input instanceof URL) ? input?.headers : undefined));
      if (!(headers.get("content-type") || "").toLowerCase().includes("application/json")) return init;

      const payload = JSON.parse(init.body);
      if (payload && typeof payload === "object" && !payload.domain) {
        const chosen = document.querySelector('select[name="domain"]')?.value;
        if (chosen && domains.includes(chosen)) return { ...init, body: JSON.stringify({ ...payload, domain: chosen }) };
      }
    } catch (_) {}
    return init;
  }

  window.fetch = async (input, init = {}) => nativeFetch(input, enhanceAdminPayload(input, init));

  async function loadConfig() {
    try {
      const response = await nativeFetch("/api/auth/config", { credentials: "same-origin" });
      if (!response.ok) return;
      const config = await response.json();
      if (Array.isArray(config?.mailDomains) && config.mailDomains.length) {
        domains = config.mailDomains.filter((value) => typeof value === "string" && value.includes("."));
      }
    } catch (_) {}
  }

  function apply() {
    brandUi();
    ensureMailboxPicker();
    ensureDomainField();
  }

  let queued = false;
  const schedule = () => {
    if (queued) return;
    queued = true;
    requestAnimationFrame(() => {
      queued = false;
      apply();
    });
  };

  new MutationObserver((records) => {
    if (records.some((record) => record.addedNodes.length || record.removedNodes.length)) schedule();
  }).observe(document.documentElement, { childList: true, subtree: true });

  window.addEventListener("resize", schedule, { passive: true });
  document.addEventListener("DOMContentLoaded", schedule, { once: true });
  loadConfig().finally(schedule);
  schedule();
})();
