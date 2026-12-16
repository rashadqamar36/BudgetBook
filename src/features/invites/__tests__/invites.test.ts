import { describe, expect, it } from "vitest";
import { inviteFromSearch, inviteLink, inviteProblem } from "../invites";
import { friendlyAuthError } from "@/features/auth/validation";

const CODE = "a".repeat(32) + "0123456789abcdef0123456789abcdef";

describe("invite links", () => {
  it("builds a sign-up link that carries the code", () => {
    expect(inviteLink("https://budget.example.com/", CODE)).toBe(`https://budget.example.com/sign-up/?invite=${CODE}`);
    expect(inviteFromSearch(new URL(inviteLink("https://x.test", CODE)).search)).toBe(CODE);
  });

  it("ignores anything that is not a real code", () => {
    expect(inviteFromSearch("")).toBeNull();
    expect(inviteFromSearch("?invite=short")).toBeNull();
    expect(inviteFromSearch(`?invite=${CODE}zz`)).toBeNull();
    expect(inviteFromSearch(`?invite=${CODE.toUpperCase()}`)).toBe(CODE);
  });

  it("lets the form be used only with a usable link, or for the very first account", () => {
    expect(inviteProblem("valid")).toBeNull();
    expect(inviteProblem("open")).toBeNull();
    for (const s of ["used", "expired", "cancelled", "unknown", "required"] as const) expect(inviteProblem(s)).toBeTruthy();
    expect(inviteProblem("used")).toMatch(/only once/);
  });

  it("explains a refused sign-up plainly", () => {
    expect(friendlyAuthError("Database error saving new user")).toMatch(/invite link/);
    expect(friendlyAuthError("BB_INVITE_USED: this invite link was already used")).toMatch(/already been used/);
    expect(friendlyAuthError("BB_INVITE_REQUIRED: an invite link is needed")).toMatch(/need an invite link/);
  });
});
