const encoder = new TextEncoder();
const PASSWORD_ALGORITHM = "PBKDF2-HMAC-SHA-256" as const;
const PASSWORD_HASH_BYTES = 32;
const PASSWORD_SALT_BYTES = 16;
const BASE32_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

export const MIN_PASSWORD_LENGTH = 12;
export const MAX_PASSWORD_LENGTH = 256;

export interface PasswordRecord {
  hash: string;
  salt: string;
  algorithm: typeof PASSWORD_ALGORITHM;
  iterations: number;
}

export function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

export function base64UrlToBytes(value: string): Uint8Array {
  if (!/^[A-Za-z0-9_-]+$/.test(value)) throw new Error("Invalid base64url value");
  const normalized = value.replace(/-/g, "+").replace(/_/g, "/");
  const binary = atob(normalized.padEnd(Math.ceil(normalized.length / 4) * 4, "="));
  return Uint8Array.from(binary, (character) => character.charCodeAt(0));
}

export function randomBytes(length: number): Uint8Array {
  if (!Number.isSafeInteger(length) || length < 1 || length > 65_536) {
    throw new Error("Invalid random byte length");
  }
  return crypto.getRandomValues(new Uint8Array(length));
}

export function randomToken(): string {
  return bytesToBase64Url(randomBytes(32));
}

export async function sha256(value: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", encoder.encode(value));
  return bytesToBase64Url(new Uint8Array(digest));
}

export async function keyedHash(secret: string, purpose: string, value: string): Promise<string> {
  if (secret.length < 32) throw new Error("AUTH_ENCRYPTION_KEY must contain at least 32 characters");
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const digest = await crypto.subtle.sign("HMAC", key, encoder.encode(`${purpose}\0${value}`));
  return bytesToBase64Url(new Uint8Array(digest));
}

export function constantTimeEqual(left: Uint8Array, right: Uint8Array): boolean {
  const length = Math.max(left.length, right.length);
  let difference = left.length ^ right.length;
  for (let index = 0; index < length; index += 1) {
    difference |= (left[index] ?? 0) ^ (right[index] ?? 0);
  }
  return difference === 0;
}

export function validateNewPassword(password: unknown): asserts password is string {
  if (typeof password !== "string") throw new Error("La contraseña es obligatoria");
  const characters = Array.from(password).length;
  if (characters < MIN_PASSWORD_LENGTH) {
    throw new Error(`La contraseña debe contener al menos ${MIN_PASSWORD_LENGTH} caracteres`);
  }
  if (characters > MAX_PASSWORD_LENGTH) {
    throw new Error(`La contraseña no puede superar ${MAX_PASSWORD_LENGTH} caracteres`);
  }
}

async function derivePassword(
  password: string,
  salt: Uint8Array,
  iterations: number
): Promise<Uint8Array> {
  const keyMaterial = await crypto.subtle.importKey(
    "raw",
    encoder.encode(password),
    "PBKDF2",
    false,
    ["deriveBits"]
  );
  const derived = await crypto.subtle.deriveBits(
    { name: "PBKDF2", hash: "SHA-256", salt: new Uint8Array(salt).buffer, iterations },
    keyMaterial,
    PASSWORD_HASH_BYTES * 8
  );
  return new Uint8Array(derived);
}

export async function hashPassword(
  password: string,
  iterations: number,
  saltValue?: string
): Promise<PasswordRecord> {
  validateNewPassword(password);
  if (!Number.isSafeInteger(iterations) || iterations < 1) {
    throw new Error("Invalid PBKDF2 iteration count");
  }
  const salt = saltValue ? base64UrlToBytes(saltValue) : randomBytes(PASSWORD_SALT_BYTES);
  if (salt.byteLength < PASSWORD_SALT_BYTES) throw new Error("Password salt is too short");
  const hash = await derivePassword(password, salt, iterations);
  return {
    hash: bytesToBase64Url(hash),
    salt: bytesToBase64Url(salt),
    algorithm: PASSWORD_ALGORITHM,
    iterations
  };
}

export async function verifyPassword(
  password: unknown,
  record: Pick<PasswordRecord, "hash" | "salt" | "algorithm" | "iterations">
): Promise<boolean> {
  if (typeof password !== "string" || Array.from(password).length > MAX_PASSWORD_LENGTH) return false;
  if (record.algorithm !== PASSWORD_ALGORITHM || !Number.isSafeInteger(record.iterations)) return false;
  try {
    const expected = base64UrlToBytes(record.hash);
    const actual = await derivePassword(password, base64UrlToBytes(record.salt), record.iterations);
    return constantTimeEqual(actual, expected);
  } catch {
    return false;
  }
}

export function passwordNeedsRehash(record: Pick<PasswordRecord, "algorithm" | "iterations">, target: number): boolean {
  return record.algorithm !== PASSWORD_ALGORITHM || record.iterations < target;
}

export function generateRecoveryCodes(count = 10): string[] {
  if (!Number.isSafeInteger(count) || count < 1 || count > 20) throw new Error("Invalid code count");
  return Array.from({ length: count }, () => {
    const entropy = randomBytes(15);
    let code = "";
    for (const byte of entropy) code += BASE32_ALPHABET[byte % BASE32_ALPHABET.length];
    return `${code.slice(0, 5)}-${code.slice(5, 10)}-${code.slice(10, 15)}`;
  });
}

export function normalizeRecoveryCode(value: string): string {
  return value.toUpperCase().replace(/[^A-Z2-9]/g, "");
}

export async function hashRecoveryCode(value: string): Promise<string> {
  return sha256(normalizeRecoveryCode(value));
}
