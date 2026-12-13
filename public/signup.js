"use strict";
(async function () {
  const form=document.getElementById("signup-form");
  const status=document.getElementById("signup-status");
  const select=document.getElementById("signup-domain");
  try {
    const response=await fetch("/api/auth/config",{cache:"no-store",credentials:"same-origin"});
    if (!response.ok) throw new Error("config");
    const config=await response.json();
    const domains=Array.isArray(config.signup?.domains)?config.signup.domains.filter(x=>["relnets.com","relead.com.mx"].includes(x)):[];
    if (!config.sso?.enabled || !domains.length) {
      status.textContent="El registro todavía no está disponible.";
      return;
    }
    for (const domain of domains) {
      const option=document.createElement("option");
      option.value=domain; option.textContent="@"+domain; select.append(option);
    }
    form.hidden=false;
    status.textContent="Selecciona una dirección para comenzar.";
  } catch { status.textContent="No fue posible consultar el registro. Inténtalo más tarde."; }
})();
