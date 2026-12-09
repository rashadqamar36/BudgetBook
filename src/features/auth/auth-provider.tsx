"use client";

import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import type { Session, User } from "@supabase/supabase-js";
import { AUTH_STORAGE_KEY, isSupabaseConfigured, supabase } from "@/data/remote/supabase";
import { readStoredSession } from "./stored-session";

interface AuthState {
  /** false until the stored session has been read from the device */
  ready: boolean;
  session: Session | null;
  user: User | null;
  configured: boolean;
}

const AuthContext = createContext<AuthState>({ ready: false, session: null, user: null, configured: false });

type State = Omit<AuthState, "configured">;

function fromStorage(): State {
  const stored = readStoredSession(globalThis.localStorage, AUTH_STORAGE_KEY);
  return { ready: true, session: stored, user: stored?.user ?? null };
}

/**
 * Keeps you signed in on this device, with or without a connection.
 *
 * Supabase's access token lasts about an hour. Offline, it cannot be renewed, and
 * supabase-js then reports "no session" (after retrying for a while) even though the
 * refresh token is still stored. That would send you to the sign-in screen, which
 * needs the internet. So the app opens straight from the session stored on the
 * device, and only signs you out when Supabase actually removes it (you signed out,
 * or the server rejected it). Once the connection is back, Supabase renews the
 * token and sync catches up.
 */
export function AuthProvider({ children }: { children: ReactNode }) {
  const configured = isSupabaseConfigured();
  const [state, setState] = useState<State>({ ready: !configured, session: null, user: null });

  useEffect(() => {
    if (!configured) return;
    const client = supabase();
    let active = true;

    // Open right away from what is stored on the device: no network wait.
    // (Applied in a microtask, before getSession can answer, so it never overrides it.)
    void Promise.resolve().then(() => {
      const initial = fromStorage();
      if (active && initial.user) setState((prev) => (prev.ready ? prev : initial));
    });

    /** Supabase reported a session, or none. "None" only counts if it really is gone from the device. */
    const apply = (session: Session | null) => {
      if (!active) return;
      setState(session ? { ready: true, session, user: session.user } : fromStorage());
    };

    client.auth.getSession().then(({ data }) => apply(data.session));
    const { data: sub } = client.auth.onAuthStateChange((event, session) => {
      if (event === "SIGNED_OUT") {
        if (active) setState({ ready: true, session: null, user: null });
        return;
      }
      apply(session);
    });

    // Back online: renew the token now instead of waiting for the next timer tick.
    const onOnline = () => void client.auth.getSession().then(({ data }) => apply(data.session));
    window.addEventListener("online", onOnline);

    return () => {
      active = false;
      sub.subscription.unsubscribe();
      window.removeEventListener("online", onOnline);
    };
  }, [configured]);

  const value = useMemo(() => ({ ...state, configured }), [state, configured]);
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthState {
  return useContext(AuthContext);
}
