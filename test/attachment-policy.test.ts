import { describe, it, expect } from "vitest";
import { metadataBlock, contentBlock, checkedDownload } from "../src/attachment-policy";

const binary = "application/octet-stream";
const encode = (s: string) => new TextEncoder().encode(s);

describe("attachment policy", () => {
  it("distinguishes active double extensions, controls, macros and normal multi-dot names", () => {
    expect(metadataBlock("report.pdf.EXE. ", binary)).toMatch(/Doble/);
    expect(metadataBlock("report.ＪＳ", binary)).toBeTruthy();
    expect(metadataBlock("report\u202epdf.txt", binary)).toMatch(/invisibles/);
    expect(metadataBlock("table.XLSM", binary)).toMatch(/macros/);
    expect(metadataBlock("file.bin", "application/vnd.ms-word.document.macroEnabled.12")).toMatch(/macros/);
    expect(metadataBlock("report.final.2026.pdf", "application/pdf")).toBeNull();
  });

  it("checks signatures even for neutral names without trying to unpack archives", () => {
    expect(contentBlock("file.bin", binary, encode("MZ"))).toMatch(/ejecutable/);
    expect(contentBlock("logo.jpg", "image/jpeg", encode("%PDF-1.7"))).toBeTruthy();
    expect(contentBlock("document.pdf", binary, encode("%PDF-1.7"))).toBeNull();
    expect(contentBlock("data.zip", "application/zip", encode("PK"))).toBeNull();
    expect(contentBlock("data.txt", "text/plain", encode("Hola"))).toBeNull();
  });

  it("marks compressed containers even when the extension is unrecognized", async () => {
    const bytes = encode("PK\x03\x04synthetic");
    const file = {body:new Response(bytes).body, size:bytes.length} as R2ObjectBody;
    const result = await checkedDownload(file, "other.bin", binary, new Headers());
    expect(result.headers.get("x-attachment-container")).toBe("archive");
    expect(new Uint8Array(await result.arrayBuffer())).toEqual(bytes);
  });

  it("replays a split prefix, the rest of its chunk, and all later chunks without alteration", async () => {
    const chunks = ["%", "PDF-1.7", "a".repeat(300), "end"];
    const body = new ReadableStream({start(controller) {
      for (const part of chunks) controller.enqueue(encode(part));
      controller.close();
    }});
    const file = {body, size:chunks.join("").length} as R2ObjectBody;
    const result = await checkedDownload(file, "sample.pdf", "application/pdf", new Headers());
    expect(await result.text()).toBe(chunks.join(""));
  });
});
