"use client";

import { ThemeProvider } from "next-themes";
import { Toaster } from "sonner";
import { AuthProvider } from "@/features/auth/auth-provider";
import { SyncProvider } from "@/features/sync/sync-provider";
import { ServiceWorkerRegistration } from "./service-worker-registration";

export function Providers({ children }: { children: React.ReactNode }) {
  return (
    <ThemeProvider attribute="class" defaultTheme="system" enableSystem disableTransitionOnChange>
      <AuthProvider>
        <SyncProvider>{children}</SyncProvider>
      </AuthProvider>
      <Toaster position="top-center" richColors closeButton />
      <ServiceWorkerRegistration />
    </ThemeProvider>
  );
}
