(() => {
  const BRAND = "Mail RelNets";
  const MARK = "/brand/relnets-mark.png";
  let domains = ["relnets.com", "relead.com.mx"];
  let scheduled = false;

  const setText = (el, value) => {
    if (el && el.textContent !== value) el.textContent = value;
  };

  const setAttr = (el, name, value) => {
    if (el && el.getAttribute(name) !== value) el.setAttribute(name, value);
  };

  const replaceBrandText = (root = document) => {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    const nodes = [];
    while (walker.nextNode()) nodes.push(walker.currentNode);

    for (const node of nodes) {
      const current = node.nodeValue || "";
      if (/Relead Mail/i.test(current)) {
        node.nodeValue = current.replace(/Relead Mail/gi, BRAND);
      }
    }

    if (document.title !== BRAND) document.title = BRAND;

    document.querySelectorAll(".brand-mark img, .placeholder-symbol img").forEach((img) => {
      setAttr(img, "src", MARK);
      setAttr(img, "alt", "RelNets");
    });

    document.querySelectorAll(".brand-name").forEach((el) => setText(el, BRAND));
    document.querySelectorAll(".brand-subtitle").forEach((el) => setText(el, "Secure Mail Workspace"));
  };

  const ensureDomainField = () => {
    document.querySelectorAll('input[name="localPart"]').forEach((local) => {
      const form = local.closest("form");
      if (!form || form.querySelector('[name="domain"]')) return;

      const field = local.closest(".field") || local.parentElement;
      if (!field) return;

      const label = field.querySelector("label");
      if (label && label.textContent !== "Dirección antes de @") {
        label.textContent = "Dirección antes de @";
      }

      const wrap = document.createElement("div");
      wrap.className = "field mail-domain-field";
      const domainLabel = document.createElement("label");
      domainLabel.textContent = "Dominio";
      const select = document.createElement("select");
      select.name = "domain";
      select.required = true;
      select.setAttribute("aria-label", "Dominio del buzón");

      for (const domain of domains) {
        const option = document.createElement("option");
        option.value = domain;
        option.textContent = `@${domain}`;
        select.appendChild(option);
      }

      wrap.append(domainLabel, select);
      field.insertAdjacentElement("afterend", wrap);
    });
  };

  const addMultiDomainHint = () => {
    const switcher = document.querySelector("[data-mailbox-selector], .mailbox-selector, #mailboxSelector");
    if (!switcher || switcher.parentElement?.querySelector(".multi-domain-note")) return;

    const note = document.createElement("div");
    note.className = "multi-domain-note";
    note.textContent = domains.map((d) => `@${d}`).join("  ·  ");
    switcher.insertAdjacentElement("afterend", note);
  };

  const apply = () => {
    scheduled = false;
    replaceBrandText();
    ensureDomainField();
    addMultiDomainHint();
  };

  const scheduleApply = () => {
    if (scheduled) return;
    scheduled = true;
    requestAnimationFrame(apply);
  };

  const nativeFetch = window.fetch.bind(window);
  window.fetch = async (input, init = {}) => {
    try {
      const url =
        typeof input === "string"
          ? input
          : input instanceof URL
            ? input.href
            : input?.url || "";
      const method = String(
        init.method ||
          (typeof input !== "string" && !(input instanceof URL) ? input?.method : "GET") ||
          "GET"
      ).toUpperCase();

      const isMailboxCreate =
        method === "POST" &&
        (url.includes("/api/admin/mailboxes") ||
          url.includes("/api/admin/users-with-mailbox"));

      if (isMailboxCreate && typeof init.body === "string") {
        const headers = new Headers(
          init.headers ||
            (typeof input !== "string" && !(input instanceof URL) ? input?.headers : undefined)
        );
        const contentType = headers.get("content-type") || "";

        if (contentType.toLowerCase().includes("application/json")) {
          const payload = JSON.parse(init.body);
          if (payload && typeof payload === "object" && !payload.domain) {
            const selected = document.querySelector('select[name="domain"]')?.value;
            if (selected && domains.includes(selected)) {
              payload.domain = selected;
              init = { ...init, body: JSON.stringify(payload) };
            }
          }
        }
      }
    } catch {
      // Progressive enhancement must never block the original request.
    }

    return nativeFetch(input, init);
  };

  nativeFetch("/api/auth/config", { credentials: "same-origin" })
    .then((response) => (response.ok ? response.json() : null))
    .then((config) => {
      if (Array.isArray(config?.mailDomains) && config.mailDomains.length) {
        domains = config.mailDomains.filter(
          (domain) => typeof domain === "string" && !domain.includes("@")
        );
      }
    })
    .catch(() => {})
    .finally(scheduleApply);

  new MutationObserver((records) => {
    if (records.some((record) => record.addedNodes.length || record.removedNodes.length)) {
      scheduleApply();
    }
  }).observe(document.documentElement, { childList: true, subtree: true });

  document.addEventListener("DOMContentLoaded", scheduleApply, { once: true });
  scheduleApply();
})();