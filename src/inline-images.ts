import { contentBlock } from "./attachment-policy";
import type { AttachmentRow } from "./types";
import { json } from "./utils";

const MAX_BYTES = 512 * 1024;
const allowed = new Set(["image/png", "image/jpeg", "image/gif", "image/webp"]);

// Only called after getAttachment verifies the message and mailbox membership.
export async function inlineImage(file: AttachmentRow, store: R2Bucket, scan?: (bytes:ArrayBuffer)=>Promise<Response|null>): Promise<Response> {
  const unavailable = () => json({ error: "Inline preview unavailable" }, 415);
  if (!file.content_id || file.disposition !== "inline" || !allowed.has(file.mime_type) ||
      file.byte_size <= 0 || file.byte_size > MAX_BYTES) return unavailable();

  const object = await store.get(file.object_key, { range: { offset: 0, length: file.byte_size } });
  if (!object) return json({ error: "Not found" }, 404);
  const buffer = await object.arrayBuffer();
  if (object.size !== file.byte_size || buffer.byteLength !== file.byte_size) return unavailable();
  if (contentBlock(file.filename, file.mime_type, new Uint8Array(buffer))) return unavailable();
  const denied = scan ? await scan(buffer) : null;
  if (denied) return denied;
  return new Response(buffer, { headers: {
    "content-type": "application/octet-stream",
    "content-disposition": "attachment",
    "x-raster-type": file.mime_type,
    "x-content-type-options": "nosniff",
    "cache-control": "private, no-store",
    "cross-origin-resource-policy": "same-origin"
  } });
}
