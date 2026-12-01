"use client";

import { useEffect, useState } from "react";
import { SplashScreen } from "@/components/shared/splash-screen";
import { supabase } from "@/data/remote/supabase";

/**
 * Email confirmation and password-reset links land here. The Supabase client
 * exchanges the one-time code (PKCE) for a session, then we move on.
 */
export default function AuthCallbackPage() {
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    void (async () => {
    const params = new URLSearchParams(window.location.search);
    const next = params.get("next");
    const safeNext = next && next.startsWith("/") && !next.startsWith("//") ? next : "/dashboard/";
    const errorDescription = params.get("error_description");
    if (errorDescription) {
      setError(errorDescription);
      return;
    }
    const client = supabase();
    const code = params.get("code");
    (code ? client.auth.exchangeCodeForSession(code) : client.auth.getSession())
      .then(({ error: err }) => {
        if (err && !/already/i.test(err.message)) setError(err.message);
        else window.location.replace(safeNext);
      })
      .catch((err: Error) => setError(err.message));
    })();
  }, []);

  if (error) {
    return (
      <div className="grid min-h-dvh place-items-center p-6 text-center">
        <div className="max-w-sm space-y-3">
          <h1 className="text-xl font-semibold">This link didn&apos;t work</h1>
          <p className="text-sm text-muted-foreground">{error}</p>
          <a href="/sign-in/" className="text-sm font-medium text-primary">Back to sign in</a>
        </div>
      </div>
    );
  }
  return <SplashScreen />;
}
