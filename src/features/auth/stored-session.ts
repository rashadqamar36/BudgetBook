import type { Session } from "@supabase/supabase-js";

/**
 * The session supabase-js keeps on the device, read directly. It is still returned
 * when its access token has expired: offline, that token cannot be renewed yet, but
 * the stored refresh token will renew it once the connection is back. Supabase
 * deletes this entry on sign-out or when the server rejects the refresh token, so
 * an entry that is still here means you are still signed in on this device.
 */
export function readStoredSession(storage: Pick<Storage, "getItem"> | undefined, key: string): Session | null {
  try {
    const raw = storage?.getItem(key);
    if (!raw) return null;
    const value = JSON.parse(raw) as Partial<Session> | null;
    if (
      !value ||
      typeof value.access_token !== "string" ||
      typeof value.refresh_token !== "string" ||
      !value.refresh_token ||
      typeof value.user?.id !== "string"
    ) {
      return null;
    }
    return value as Session;
  } catch {
    return null;
  }
}
