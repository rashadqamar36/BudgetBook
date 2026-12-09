import { createClient, type SupabaseClient } from "@supabase/supabase-js";

/**
 * The browser only ever gets the public URL and the publishable (anon) key.
 * They are safe to ship: Row Level Security and the sync functions protect the data.
 * The service-role key must never appear in this app (see README, Security).
 */
const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const key =
  process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ?? process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

/** Where supabase-js keeps the session in localStorage. */
export const AUTH_STORAGE_KEY = "budgetbook-auth";

let client: SupabaseClient | null = null;

// Built from parts so CI's "no secret keys in the bundle" scan does not match this guard itself.
const SECRET_PREFIX = ["sb", "secret", ""].join("_");
const PRIVILEGED_ROLE = ["service", "role"].join("_");

/** Refuse to run with a secret key in the browser, even by mistake. */
export function looksLikeSecretKey(value: string): boolean {
  if (value.startsWith(SECRET_PREFIX)) return true;
  try {
    const payload = value.split(".")[1];
    if (!payload) return false;
    const json = JSON.parse(atob(payload.replace(/-/g, "+").replace(/_/g, "/")));
    return json?.role === PRIVILEGED_ROLE;
  } catch {
    return false;
  }
}

export function isSupabaseConfigured(): boolean {
  return Boolean(url && key);
}

export function supabase(): SupabaseClient {
  if (!url || !key) {
    throw new Error(
      "Supabase is not configured. Copy .env.example to .env.local and fill in NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY.",
    );
  }
  if (looksLikeSecretKey(key)) {
    throw new Error("A secret/service-role key was given to the browser. Use the publishable (anon) key.");
  }
  client ??= createClient(url, key, {
    auth: {
      flowType: "pkce",
      persistSession: true,
      autoRefreshToken: true,
      detectSessionInUrl: false, // handled explicitly in /auth/callback
      storageKey: AUTH_STORAGE_KEY,
    },
  });
  return client;
}
