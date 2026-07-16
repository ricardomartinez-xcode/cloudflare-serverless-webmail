import { describe, expect, it } from "vitest";
import { hashPassword, verifyPassword } from "../src/security";

describe("PBKDF2 workerd budget", () => {
  it("measures the production iteration target in the Workers runtime", async () => {
    const started = performance.now();
    const record = await hashPassword("frase de contraseña para medición", 310_000);
    const hashMilliseconds = performance.now() - started;
    const verifyStarted = performance.now();
    expect(await verifyPassword("frase de contraseña para medición", record)).toBe(true);
    const verifyMilliseconds = performance.now() - verifyStarted;
    console.info("pbkdf2_workerd_measurement", {
      iterations: 310_000,
      hashMilliseconds: Math.round(hashMilliseconds),
      verifyMilliseconds: Math.round(verifyMilliseconds)
    });
    expect(hashMilliseconds).toBeLessThan(5_000);
    expect(verifyMilliseconds).toBeLessThan(5_000);
  });
});
