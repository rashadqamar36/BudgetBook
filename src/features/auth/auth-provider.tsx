"use client";

import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import type { Session, User } from "@supabase/supabase-js";
import { isSupabaseConfigured, supabase } from "@/data/remote/supabase";

interface AuthState {
  /** false until the stored session has been read from the device */
  ready: boolean;
  session: Session | null;
  user: User | null;
  configured: boolean;
}

const AuthContext = createContext<AuthState>({ ready: false, session: null, user: null, configured: false });

/**
 * Reads the session stored on the device. This works offline, so the app opens
 * with your last session even without a connection; Supabase refreshes the
 * token automatically when the network is back.
 */
export function AuthProvider({ children }: { children: ReactNode }) {
  const configured = isSupabaseConfigured();
  const [state, setState] = useState<Omit<AuthState, "configured">>({ ready: !configured, session: null, user: null });

  useEffect(() => {
    if (!configured) return;
    const client = supabase();
    let active = true;
    client.auth.getSession().then(({ data }) => {
      if (active) setState({ ready: true, session: data.session, user: data.session?.user ?? null });
    });
    const { data: sub } = client.auth.onAuthStateChange((_event, session) => {
      setState({ ready: true, session, user: session?.user ?? null });
    });
    return () => {
      active = false;
      sub.subscription.unsubscribe();
    };
  }, [configured]);

  const value = useMemo(() => ({ ...state, configured }), [state, configured]);
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthState {
  return useContext(AuthContext);
}
