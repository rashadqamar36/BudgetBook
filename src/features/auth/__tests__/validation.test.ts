import { describe, expect, it } from "vitest";
import { displayLogin, isWeakPin, loginIdentifier, pinSchema, usernameSchema, usernameToEmail } from "../validation";

describe("username and PIN sign-in", () => {
  it("normalises usernames and rejects odd characters", () => {
    expect(usernameSchema.parse("  Rashad_36 ")).toBe("rashad_36");
    expect(usernameSchema.safeParse("ab").success).toBe(false);
    expect(usernameSchema.safeParse("has space").success).toBe(false);
    expect(usernameSchema.safeParse("a@b").success).toBe(false);
    expect(usernameSchema.safeParse("-leading").success).toBe(false);
  });

  it("wants exactly 6 digits that are not trivially guessable", () => {
    expect(pinSchema.safeParse("480913").success).toBe(true);
    expect(pinSchema.safeParse("12345").success).toBe(false);
    expect(pinSchema.safeParse("12345a").success).toBe(false);
    for (const weak of ["000000", "111111", "123456", "654321", "890123"]) expect(isWeakPin(weak)).toBe(true);
    expect(isWeakPin("112233")).toBe(false);
  });

  it("maps a username to its internal address and back", () => {
    const email = usernameToEmail("rashad");
    expect(email).toBe("rashad@users.budgetbook.invalid");
    expect(loginIdentifier(" Rashad ")).toEqual({ email });
    expect(displayLogin(email)).toBe("rashad");
  });

  it("still lets older email accounts sign in", () => {
    expect(loginIdentifier("Me@Mail.com")).toEqual({ email: "me@mail.com" });
    expect(displayLogin("me@mail.com")).toBe("me@mail.com");
    expect(loginIdentifier("")).toEqual({ error: "Enter your username." });
  });
});
