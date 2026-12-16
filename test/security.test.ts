import { describe, expect, it } from "vitest";
import { buildSessionCookie, clearSessionCookie, requireCsrf } from "../src/auth";
import {
  bytesToBase64Url,
  generateRecoveryCodes,
  hashPassword,
  hashRecoveryCode,
  passwordNeedsRehash,
  randomBytes,
  sha256,
  validateNewPassword,
  verifyPassword
} from "../src/security";
import type { Principal } from "../src/types";

describe("password storage", () => {
  const salt = "AAECAwQFBgcICQoLDA0ODw";

  it("derives deterministic PBKDF2 records and verifies the right password", async () => {
    const first = await hashPassword("una frase larga y segura", 1_000, salt);
    const second = await hashPassword("una frase larga y segura", 1_000, salt);
    expect(first).toEqual(second);
    expect(first.algorithm).toBe("PBKDF2-HMAC-SHA-256");
    await expect(verifyPassword("una frase larga y segura", first)).resolves.toBe(true);
    await expect(verifyPassword("una frase larga incorrecta", first)).resolves.toBe(false);
  });

  it("rejects short or excessive passwords without silently truncating", () => {
    expect(() => validateNewPassword("demasiado-corta")).not.toThrow();
    expect(() => validateNewPassword("corta")).toThrow(/6/);
    expect(() => validateNewPassword("a".repeat(6))).not.toThrow();
    expect(() => validateNewPassword("🐚".repeat(5))).toThrow(/6/);
    expect(() => validateNewPassword("🐚".repeat(6))).not.toThrow();
    expect(() => validateNewPassword("x".repeat(256))).not.toThrow();
    expect(() => validateNewPassword("x".repeat(257))).toThrow(/256/);
  });

  it("detects records that need stronger parameters", () => {
    expect(passwordNeedsRehash({ algorithm: "PBKDF2-HMAC-SHA-256", iterations: 100_000 }, 310_000)).toBe(true);
    expect(passwordNeedsRehash({ algorithm: "PBKDF2-HMAC-SHA-256", iterations: 310_000 }, 310_000)).toBe(false);
  });
});

describe("session and recovery credentials", () => {
  it("creates 256-bit random tokens and one-time-code shaped recovery values", () => {
    expect(bytesToBase64Url(randomBytes(32))).toMatch(/^[A-Za-z0-9_-]{43}$/);
    const codes = generateRecoveryCodes();
    expect(new Set(codes).size).toBe(10);
    expect(codes.every((code) => /^[A-Z2-9]{5}(?:-[A-Z2-9]{5}){2}$/.test(code))).toBe(true);
  });

  it("normalizes recovery codes before hashing", async () => {
    await expect(hashRecoveryCode("ABCDE-FGHIJ-KLMNP")).resolves.toBe(
      await hashRecoveryCode("abcde fghij klmnp")
    );
  });

  it("emits the required secure host-only session cookie", () => {
    const cookie = buildSessionCookie("a".repeat(43), "2030-01-01T00:00:00.000Z", 3600);
    expect(cookie).toContain("__Host-webmail_session=");
    expect(cookie).toContain("Secure");
    expect(cookie).toContain("HttpOnly");
    expect(cookie).toContain("SameSite=Strict");
    expect(cookie).toContain("Path=/");
    expect(cookie).toContain("Max-Age=3600");
    expect(cookie).not.toContain("Domain=");
    expect(clearSessionCookie()).toContain("Max-Age=0");
  });

  it("binds CSRF validation to the session hash and exact Origin", async () => {
    const token = bytesToBase64Url(randomBytes(32));
    const principal = {
      csrfTokenHash: await sha256(token),
      user: { globalRole: "user" }
    } as Principal;
    await expect(requireCsrf(new Request("https://mail.relead.com.mx/api/test", {
      method: "POST",
      headers: { origin: "https://mail.relead.com.mx", "x-csrf-token": token }
    }), principal)).resolves.toBeUndefined();
    await expect(requireCsrf(new Request("https://mail.relead.com.mx/api/test", {
      method: "POST",
      headers: { origin: "https://evil.example", "x-csrf-token": token }
    }), principal)).rejects.toMatchObject({ status: 403 });
    await expect(requireCsrf(new Request("https://mail.relead.com.mx/api/test", {
      method: "POST",
      headers: { origin: "https://mail.relead.com.mx", "x-csrf-token": bytesToBase64Url(randomBytes(32)) }
    }), principal)).rejects.toMatchObject({ status: 403 });
  });
});
