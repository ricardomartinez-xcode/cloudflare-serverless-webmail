import assert from "node:assert/strict";
import fs from "node:fs";

const appSource = fs.readFileSync(new URL("../public/app.js", import.meta.url), "utf8");
const start = appSource.indexOf('const body = createElement("section", "message-body")');
const end = appSource.indexOf("append(article, toolbar, head, body);", start);
const renderer = appSource.slice(start, end);

assert.ok(start >= 0 && end > start, "No se encontró el renderizador del cuerpo del correo");
assert.ok(renderer.includes('frame.setAttribute("sandbox", "allow-popups allow-popups-to-escape-sandbox")'), "El HTML del correo debe permanecer aislado, permitiendo abrir enlaces externos en otra pestaña");
assert.ok(renderer.includes("default-src 'none'"), "El iframe debe conservar una CSP restrictiva");
assert.ok(renderer.includes("img-src https: data:"), "Las imágenes remotas HTTPS y embebidas deben poder mostrarse");
assert.ok(renderer.includes("script-src 'none'"), "Los scripts del correo deben permanecer bloqueados");
assert.ok(renderer.includes("object-src 'none'"), "Los objetos embebidos del correo deben permanecer bloqueados");
assert.ok(renderer.includes("form-action 'none'"), "Los formularios del correo deben permanecer bloqueados");
assert.ok(renderer.includes('<base target="_blank">'), "Los enlaces del correo deben abrirse fuera del iframe aislado");
assert.ok(renderer.includes("pre.hidden = true"), "Los correos HTML deben ocultar inicialmente el fallback de texto");
assert.ok(renderer.includes("frame.hidden = false"), "Los correos HTML deben mostrarse inicialmente como HTML seguro");
assert.ok(renderer.includes('"Ver versión de texto"'), "La vista HTML debe conservar una opción para mostrar el texto alternativo");

const workerSource = fs.readFileSync(new URL("../src/index.ts", import.meta.url), "utf8");
assert.ok(workerSource.includes("img-src 'self' https: data:"), "La CSP principal debe permitir las imágenes HTTPS del iframe srcdoc");
assert.ok(workerSource.includes("script-src 'self' https://challenges.cloudflare.com"), "La CSP principal debe mantener la restricción de scripts");

console.log("Email reader policy: OK");
