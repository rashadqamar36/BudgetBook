"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";
import { SplashScreen } from "@/components/shared/splash-screen";
import { useAuth } from "./auth-provider";
import { NotConfigured } from "./not-configured";

/** Screens inside the app need a session. The check is local, so it works offline. */
export function AuthGate({ children }: { children: React.ReactNode }) {
  const { ready, user, configured } = useAuth();
  const router = useRouter();

  useEffect(() => {
    if (configured && ready && !user) router.replace("/sign-in/");
  }, [configured, ready, user, router]);

  if (!configured) return <NotConfigured />;
  if (!ready || !user) return <SplashScreen />;
  return <>{children}</>;
}
