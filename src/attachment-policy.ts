import { json } from "./utils";

// Signature checks only. The sandboxed browser still has to decode the raster.
export function rasterMime(bytes: Uint8Array): string | null {
  const ascii = (start: number, end: number) => String.fromCharCode(...bytes.subarray(start, end));
  if (bytes.length < 12) return null;
  if (ascii(0, 8) === "\x89PNG\r\n\x1a\n" && ascii(12, 16) === "IHDR") return "image/png";
  if (bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255) return "image/jpeg";
  if (["GIF87a", "GIF89a"].includes(ascii(0, 6))) return "image/gif";
  if (ascii(0, 4) === "RIFF" && ascii(8, 12) === "WEBP" &&
      ["VP8 ", "VP8L", "VP8X"].includes(ascii(12, 16))) return "image/webp";
  return null;
}

const active = /\.(?:exe|scr|com|bat|cmd|pif|msi|msp|dll|cpl|hta|js|jse|vbs|vbe|wsf|wsh|ps1|psm1|lnk|reg|jar|apk|app|command|sh|desktop|url|iso|img|dmg|html?|xhtml|svgz?)$/i;
const macros = /\.(?:docm|dotm|xlsm|xlsb|xltm|xlam|pptm|potm|ppam|ppsm|sldm)$/i;
const activeMime = /^(?:application\/(?:x-msdownload|x-dosexec|x-msdos-program|x-executable|x-sh|javascript|x-javascript|java-archive|x-msi|xhtml\+xml)|text\/(?:html|javascript)|image\/svg\+xml)$/i;
const disguised = /\.(?:pdf|png|jpe?g|gif|webp|docx?|xlsx?|pptx?|txt|csv)\s*\.[^.]+$/i;
const knownTypes = new Map([
  ["png","image/png"], ["jpg","image/jpeg"], ["jpeg","image/jpeg"],
  ["gif","image/gif"], ["webp","image/webp"], ["pdf","application/pdf"]
]);

const checkedTypes = new Set(knownTypes.values());

export function metadataBlock(filename: string, mime: string): string | null {
  const name = filename.normalize("NFKC").replace(/[.\s]+$/u, "");
  if (/[\u202a-\u202e\u2066-\u2069\u200b-\u200f\ufeff]/u.test(name)) {
    return "El nombre incluye caracteres invisibles o de cambio de dirección.";
  }
  if (macros.test(name) || /macroenabled/i.test(mime)) return "El formato admite macros.";
  if (active.test(name) || activeMime.test(mime)) {
    return disguised.test(name) ? "Doble extensión con contenido activo." : "Formato ejecutable o contenido activo.";
  }
  return null;
}

export function contentBlock(filename: string, mime: string, bytes: Uint8Array): string | null {
  const blocked = metadataBlock(filename, mime);
  if (blocked) return blocked;
  const prefix = String.fromCharCode(...bytes.subarray(0, 16));
  if (prefix.startsWith("MZ") || prefix.startsWith("\x7fELF") || prefix.startsWith("#!")) {
    return "La firma corresponde a un ejecutable o script.";
  }
  const extension = filename.normalize("NFKC").replace(/[.\s]+$/u, "").match(/\.([a-z]+)$/i)?.[1].toLowerCase();
  const expected = knownTypes.get(extension || "");
  const detected = prefix.startsWith("%PDF-") ? "application/pdf" : rasterMime(bytes);
  const declared = mime.toLowerCase();
  if ((expected && detected !== expected) ||
      (checkedTypes.has(declared) && detected !== declared) ||
      (detected && declared !== "application/octet-stream" && declared !== detected)) {
    return "El contenido no coincide con la extensión o el tipo declarado.";
  }
  return null;
}

function archiveSignature(prefix: Uint8Array): boolean {
  const header = String.fromCharCode(...prefix);
  return ["PK\x03\x04", "PK\x05\x06", "PK\x07\x08", "Rar!\x1a\x07",
    "7z\xbc\xaf\x27\x1c", "\x1f\x8b", "BZh", "\xfd7zXZ\x00"].some(sig => header.startsWith(sig));
}

export function blockedAttachment(reason: string): Response {
  return json({code:"attachment_blocked", error:reason}, 415);
}

// Inspect the first 16 bytes of this very stream. Replay all chunks, including
// any bytes following the header, without downloading a second object version.
export async function checkedDownload(object: Pick<R2ObjectBody,"body"|"size">, filename: string, mime: string,
  headers: Headers): Promise<Response> {
  const reader = object.body.getReader();
  const chunks: Uint8Array[] = [];
  const prefix = new Uint8Array(Math.min(object.size, 16));
  let offset = 0;
  while (offset < prefix.length) {
    const {done, value} = await reader.read();
    if (done) return blockedAttachment("Archivo incompleto.");
    chunks.push(value);
    const part = value.subarray(0, prefix.length - offset);
    prefix.set(part, offset);
    offset += part.length;
  }
  const reason = contentBlock(filename, mime, prefix);
  if (reason) {
    await reader.cancel();
    return blockedAttachment(reason);
  }
  // This also covers container-based office files. No extraction is performed.
  if (archiveSignature(prefix)) headers.set("x-attachment-container", "archive");
  const body = new ReadableStream<Uint8Array>({
    async pull(controller) {
      const buffered = chunks.shift();
      if (buffered) return controller.enqueue(buffered);
      const {done, value} = await reader.read();
      if (done) controller.close();
      else controller.enqueue(value);
    },
    cancel(reason) { return reader.cancel(reason); }
  });
  return new Response(body, {headers});
}
