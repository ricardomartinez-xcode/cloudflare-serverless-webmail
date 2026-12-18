"use strict";
(async function () {
  const el = id => document.getElementById(id);
  const form = el("individual"), submit = el("create"), status = el("signup-status");
  let challenge = "", pending = false, widget;
  function error(message) {
    el("signup-error").textContent = message;
    el("signup-error").hidden = !message;
  }
  function token(value) {
    challenge = value;
    submit.disabled = pending || !value;
  }
  function options(select, domains) {
    for (const domain of domains) select.add(new Option("@" + domain,domain));
  }
  function complete({address,codes}) {
    form.reset();
    el("entry-nav").hidden = true;
    form.hidden = el("signup-form").hidden = el("back").hidden = status.hidden = true;
    el("signup-title").textContent = "Guarda tus códigos";
    el("created").textContent = "Tu buzón está listo · " + address;
    el("codes").textContent = codes.join("\n");
    el("recovery").hidden = false;
    el("created").focus();
  }
  window.addEventListener("pagehide", () => {
    form.reset();
    el("codes").textContent = el("created").textContent = "";
  });
  window.addEventListener("pageshow", e => { if (e.persisted) location.reload(); });
  el("copy").onclick = async () => {
    try {
      await navigator.clipboard.writeText(el("codes").textContent);
      el("copy-status").textContent = "Códigos copiados. Guárdalos en un lugar seguro.";
    } catch { el("copy-status").textContent = "Selecciona y copia los códigos manualmente."; }
  };
  el("saved").onchange = () => { el("continue").disabled = !el("saved").checked; };
  el("continue").onclick = () => location.replace("/");
  const code = el("verification-code");
  function verifyStep(active) {
    el("verification").hidden = !active;
    code.required = active;
    code.value = "";
    el("local").readOnly = el("contact").readOnly = el("domain").disabled = active;
    submit.textContent = active ? "Crear cuenta" : "Enviar código";
    status.textContent = active ? "Revisa tu correo. El código vence en 10 minutos." :
      "Verifica un correo externo antes de crear tu cuenta RelNets.";
    if (active) code.focus();
  }
  el("restart").onclick = () => { if (!pending) { error(""); verifyStep(false); } };
  form.onsubmit = async event => {
    event.preventDefault();
    if (!challenge || pending) return;
    const localPart = el("local").value.trim().toLowerCase();
    if (!/^[a-z][a-z0-9._-]{2,30}[a-z0-9]$/.test(localPart) || /[._-]{2}/.test(localPart)) {
      return error("Revisa tu usuario. Termina con una letra o número y separa los signos.");
    }
    if (el("password").value !== el("confirm").value) return error("Las contraseñas no coinciden.");
    pending = true;
    submit.disabled = true;
    submit.textContent = code.required ? "Creando buzón…" : "Enviando código…";
    error("");
    try {
      const response = await fetch("/api/auth/signup", {
        method:"POST", headers:{"content-type":"application/json"}, redirect:"error", cache:"no-store",
        body:JSON.stringify({localPart,domain:el("domain").value,recoveryEmail:el("contact").value.trim(),turnstileToken:challenge,
          ...(code.required ? {verificationCode:code.value.trim(),password:el("password").value} : {})})
      });
      const data = await response.json();
      if (response.status === 202 && data.verificationRequired) return verifyStep(true);
      if (response.status === 201 && data.codes?.length === 5) return complete(data);
      error(data.error || "No pudimos completar el registro.");
    } catch { error("No se pudo confirmar el alta. Prueba iniciar sesión antes de repetir el registro."); }
    finally {
      pending = false;
      submit.textContent = code.required ? "Crear cuenta" : "Enviar código";
      token("");
      if (!form.hidden) window.turnstile.reset(widget);
    }
  };
  try {
    const response = await fetch("/api/auth/config",{cache:"no-store"});
    if (!response.ok) throw new Error();
    const config = await response.json();
    const domains = config.individual?.domains || [];
    if (config.sso?.enabled && config.signup?.domains?.length) {
      options(el("signup-domain"),config.signup.domains);
      el("signup-form").hidden = false;
    }
    if (!domains.length || !config.individual.siteKey) {
      status.textContent = el("signup-form").hidden ? "Registro temporalmente no disponible." : "Verifica tu identidad con RelNets SSO.";
      return;
    }
    options(el("domain"),domains);
    form.hidden = false;
    verifyStep(false);
    const script = document.createElement("script");
    script.src = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
    script.onerror = () => error("No se pudo cargar la verificación de Cloudflare. Recarga la página.");
    script.onload = () => {
      widget = window.turnstile.render("#challenge",{
        sitekey:config.individual.siteKey, action:"signup", theme:"light", size:el("challenge").clientWidth < 300 ? "compact":"flexible",
        callback:value => token(value),
        "expired-callback":() => token(""),
        "error-callback":() => { token(""); error("No pudimos verificar tu navegador. Inténtalo de nuevo."); return true; }
      });
    };
    document.head.append(script);
  } catch { status.textContent = "No fue posible consultar el registro. Inténtalo más tarde."; }
})();
