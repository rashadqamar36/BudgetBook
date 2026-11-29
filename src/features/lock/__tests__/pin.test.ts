import { describe, expect, it } from "vitest";
import { hashPin, pinProblem, shouldLock, verifyPin } from "../pin";

describe("app lock PIN", () => {
  it("accepts 4 to 6 digits that are not trivially guessable", () => {
    expect(pinProblem("2580")).toBeNull();
    expect(pinProblem("193746")).toBeNull();
    expect(pinProblem("123")).toBe("Use 4 to 6 digits.");
    expect(pinProblem("1234567")).toBe("Use 4 to 6 digits.");
    expect(pinProblem("12a4")).toBe("Use 4 to 6 digits.");
    expect(pinProblem("0000")).toBe("Avoid repeating one digit.");
    expect(pinProblem("1234")).toBe("Avoid a run like 1234.");
    expect(pinProblem("9876")).toBe("Avoid a run like 1234.");
  });

  it("keeps only a salted hash, and verifies the right PIN only", async () => {
    const a = await hashPin("2580", 1000);
    const b = await hashPin("2580", 1000);
    expect(a.hash).toMatch(/^[0-9a-f]{64}$/);
    expect(a.salt).not.toBe(b.salt);
    expect(a.hash).not.toBe(b.hash); // same PIN, different salt
    expect(JSON.stringify(a)).not.toContain("2580");
    expect(await verifyPin("2580", a)).toBe(true);
    expect(await verifyPin("2581", a)).toBe(false);
    expect(await verifyPin("", a)).toBe(false);
  });

  it("uses a slow hash by default", async () => {
    expect((await hashPin("2580")).iterations).toBeGreaterThanOrEqual(210_000);
  });

  it("locks once the chosen time has passed", () => {
    expect(shouldLock(0, 59_000, 1)).toBe(false);
    expect(shouldLock(0, 60_000, 1)).toBe(true);
    expect(shouldLock(1000, 1000, 0)).toBe(true); // "every time": any return locks
  });
});
