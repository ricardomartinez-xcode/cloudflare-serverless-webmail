import assert from "node:assert/strict";
import fs from "node:fs";

const appSource = fs.readFileSync(new URL("../public/app.js", import.meta.url), "utf8");
const start = appSource.indexOf('const body = createElement("section", "message-body")');
const end = appSource.indexOf("append(article, toolbar, head, body);", start);
const renderer = appSource.slice(start, end);

assert.ok(start >= 0 && end > start, "No se encontró el renderizador del cuerpo del correo");
assert.ok(renderer.includes('frame.setAttribute("sandbox", "")'), "El HTML del correo debe permanecer aislado en sandbox");
assert.ok(renderer.includes("default-src 'none'"), "El iframe debe conservar una CSP restrictiva");
assert.ok(renderer.includes("form-action 'none'"), "Los formularios del correo deben permanecer bloqueados");
assert.ok(renderer.includes("pre.hidden = true"), "Los correos HTML deben ocultar inicialmente el fallback de texto");
assert.ok(renderer.includes("frame.hidden = false"), "Los correos HTML deben mostrarse inicialmente como HTML seguro");
assert.ok(renderer.includes('"Ver versión de texto"'), "La vista HTML debe conservar una opción para mostrar el texto alternativo");

console.log("Email reader policy: OK");
