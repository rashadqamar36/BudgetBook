import { describe, expect, it } from "vitest";
import { readStoredSession } from "../stored-session";

const KEY = "budgetbook-auth";
const store = (value: unknown) => ({ getItem: (k: string) => (k === KEY ? JSON.stringify(value) : null) });
const session = {
  access_token: "a.b.c",
  refresh_token: "r",
  expires_at: Math.floor(Date.now() / 1000) - 7200, // expired two hours ago
  token_type: "bearer",
  user: { id: "u1" },
};

describe("reading the stored session for offline use", () => {
  it("keeps a session whose access token has expired, since it can be renewed later", () => {
    expect(readStoredSession(store(session), KEY)?.user.id).toBe("u1");
  });

  it("returns nothing when there is no session or no storage", () => {
    expect(readStoredSession({ getItem: () => null }, KEY)).toBeNull();
    expect(readStoredSession(undefined, KEY)).toBeNull();
  });

  it("ignores broken or incomplete entries", () => {
    expect(readStoredSession({ getItem: () => "{not json" }, KEY)).toBeNull();
    expect(readStoredSession(store({ ...session, refresh_token: "" }), KEY)).toBeNull();
    expect(readStoredSession(store({ ...session, user: undefined }), KEY)).toBeNull();
    expect(readStoredSession(store(null), KEY)).toBeNull();
  });
});
