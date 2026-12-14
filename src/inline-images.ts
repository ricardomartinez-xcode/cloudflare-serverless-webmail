import type { AttachmentRow } from "./types";
import { json } from "./utils";

const MAX_BYTES = 512 * 1024;
const allowed = new Set(["image/png", "image/jpeg", "image/gif", "image/webp"]);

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

// Only called after getAttachment verifies the message and mailbox membership.
export async function inlineImage(file: AttachmentRow, store: R2Bucket): Promise<Response> {
  const unavailable = () => json({ error: "Inline preview unavailable" }, 415);
  if (!file.content_id || file.disposition !== "inline" || !allowed.has(file.mime_type) ||
      file.byte_size <= 0 || file.byte_size > MAX_BYTES) return unavailable();

  const object = await store.get(file.object_key, { range: { offset: 0, length: file.byte_size } });
  if (!object) return json({ error: "Not found" }, 404);
  const buffer = await object.arrayBuffer();
  if (object.size !== file.byte_size || buffer.byteLength !== file.byte_size) return unavailable();
  if (rasterMime(new Uint8Array(buffer)) !== file.mime_type) return unavailable();
  return new Response(buffer, { headers: {
    "content-type": "application/octet-stream",
    "content-disposition": "attachment",
    "x-raster-type": file.mime_type,
    "x-content-type-options": "nosniff",
    "cache-control": "private, no-store",
    "cross-origin-resource-policy": "same-origin"
  } });
}
