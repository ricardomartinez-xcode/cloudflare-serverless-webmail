import { describe, expect, it } from "vitest";
import {
  canonicalMailbox,
  checkSameOrigin,
  makeSnippet,
  parseAddressList,
  textFromHtml,
  truncateUtf8
} from "../src/utils";

describe("mailbox utilities", () => {
  it("canonicalizes tagged recipients without changing the domain", () => {
    expect(canonicalMailbox("Name <Alice+orders@Relead.com.mx>")).toBe(
      "alice@relead.com.mx"
    );
  });

  it("deduplicates valid address lists and reports invalid entries", () => {
    expect(parseAddressList("a@example.com; A@example.com, invalid\nb@example.com")).toEqual({
      addresses: ["a@example.com", "b@example.com"],
      invalid: ["invalid"]
    });
  });

  it("creates bounded one-line snippets", () => {
    expect(makeSnippet("Hola   mundo\n\nprueba")).toBe("Hola mundo prueba");
  });
});

describe("safe body handling", () => {
  it("derives readable text without carrying active HTML", () => {
    const text = textFromHtml(
      '<style>body{display:none}</style><p>Hola &amp; adiós</p><script>alert(1)</script>'
    );
    expect(text).toBe("Hola & adiós");
    expect(text).not.toContain("alert");
    expect(() => textFromHtml("<p>&#1114112;</p>")).not.toThrow();
  });

  it("truncates on a valid UTF-8 boundary", () => {
    const result = truncateUtf8("áéíóú", 5);
    expect(new TextEncoder().encode(result.text).byteLength).toBeLessThanOrEqual(5);
    expect(result.truncated).toBe(true);
    expect(result.text).not.toContain("�");
    expect(truncateUtf8("😀", 3)).toEqual({ text: "", truncated: true });
  });
});

describe("request trust boundaries", () => {
  it("requires the exact origin for mutations", () => {
    expect(
      checkSameOrigin(
        new Request("https://mail.relead.com.mx/api/messages/1", {
          method: "PATCH",
          headers: { origin: "https://mail.relead.com.mx" }
        })
      )
    ).toBe(true);
    expect(
      checkSameOrigin(
        new Request("https://mail.relead.com.mx/api/messages/1", {
          method: "PATCH",
          headers: { origin: "https://attacker.example" }
        })
      )
    ).toBe(false);
  });

  it("rejects a missing Origin even when Fetch Metadata says same-origin", () => {
    expect(
      checkSameOrigin(new Request("https://mail.relead.com.mx/api/messages/1", {
        method: "PATCH",
        headers: { "sec-fetch-site": "same-origin" }
      }))
    ).toBe(false);
  });
});
