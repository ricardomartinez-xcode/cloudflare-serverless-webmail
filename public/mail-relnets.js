(() => {
  const BRAND = "Mail RelNets";
  const MARK = "/brand/relnets-mark.png";
  let domains = ["relnets.com", "relead.com.mx"];

  const replaceBrandText = (root = document) => {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    const nodes = [];
    while (walker.nextNode()) nodes.push(walker.currentNode);
    for (const node of nodes) {
      if (node.nodeValue && /Relead Mail/i.test(node.nodeValue)) {
        node.nodeValue = node.nodeValue.replace(/Relead Mail/gi, BRAND);
      }
    }

    document.title = BRAND;
    document.querySelectorAll(".brand-mark img, .placeholder-symbol img").forEach((img) => {
      img.src = MARK;
      img.alt = "RelNets";
    });

    document.querySelectorAll(".brand-name").forEach((el) => { el.textContent = BRAND; });
    document.querySelectorAll(".brand-subtitle").forEach((el) => { el.textContent = "Secure Mail Workspace"; });
  };

  const ensureDomainField = () => {
    const local = document.querySelector('input[name="localPart"]');
    if (!local) return;
    const form = local.closest("form");
    if (!form || form.querySelector('[name="domain"]')) return;

    const field = local.closest(".field") || local.parentElement;
    if (!field) return;
    const label = field.querySelector("label");
    if (label) label.textContent = "Dirección antes de @";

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
  };

  const addMultiDomainHint = () => {
    const switcher = document.querySelector("[data-mailbox-selector], .mailbox-selector, #mailboxSelector");
    if (!switcher || switcher.parentElement?.querySelector(".multi-domain-note")) return;
    const note = document.createElement("div");
    note.className = "multi-domain-note";
    note.textContent = domains.map((d) => `@${d}`).join("  ·  ");
    switcher.insertAdjacentElement("afterend", note);
  };

  // The legacy UI serializes mailbox creation explicitly, so enrich those
  // API requests with the currently selected domain without changing auth/CSRF.
  const nativeFetch = window.fetch.bind(window);
  window.fetch = async (input, init = {}) => {
    try {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input?.url || "";
      const method = String(init.method || (typeof input !== "string" && !(input instanceof URL) ? input?.method : "GET") || "GET").toUpperCase();
      const isMailboxCreate = method === "POST" && (
        url.includes("/api/admin/mailboxes") ||
        url.includes("/api/admin/users-with-mailbox")
      );

      if (isMailboxCreate && typeof init.body === "string") {
        const contentType =
          new Headers(init.headers || (typeof input !== "string" && !(input instanceof URL) ? input?.headers : undefined))
            .get("content-type") || "";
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
    } catch (_) {
      // Never block the original request because of progressive UI enhancement.
    }
    return nativeFetch(input, init);
  };

  const apply = () => {
    replaceBrandText();
    ensureDomainField();
    addMultiDomainHint();
  };

  nativeFetch("/api/auth/config", { credentials: "same-origin" })
    .then((r) => r.ok ? r.json() : null)
    .then((config) => {
      if (Array.isArray(config?.mailDomains) && config.mailDomains.length) {
        domains = config.mailDomains.filter((d) => typeof d === "string" && !d.includes("@"));
      }
    })
    .catch(() => {})
    .finally(apply);

  new MutationObserver(apply).observe(document.documentElement, { childList: true, subtree: true });
  document.addEventListener("DOMContentLoaded", apply);
  apply();
})();
