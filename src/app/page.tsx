"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";
import { SplashScreen } from "@/components/shared/splash-screen";
import { useAuth } from "@/features/auth/auth-provider";

export default function Home() {
  const { ready, user } = useAuth();
  const router = useRouter();
  useEffect(() => {
    if (ready) router.replace(user ? "/dashboard/" : "/sign-in/");
  }, [ready, user, router]);
  return <SplashScreen />;
}
