"use client";

import { useEffect } from "react";
import { toast } from "sonner";

/**
 * Registers the service worker in production builds. When a new version is
 * waiting, ask before switching so nobody loses a half-typed entry.
 */
export function ServiceWorkerRegistration() {
  useEffect(() => {
    if (process.env.NODE_ENV !== "production" || !("serviceWorker" in navigator)) return;

    // On the very first visit the new worker takes control without a reload: the
    // page is already current, and reloading would throw away whatever is being typed.
    // Only a switch from an older worker (the person tapped Update) reloads.
    const hadController = !!navigator.serviceWorker.controller;
    let reloading = false;
    navigator.serviceWorker.addEventListener("controllerchange", () => {
      if (reloading || !hadController) return;
      reloading = true;
      window.location.reload();
    });

    const offerUpdate = (worker: ServiceWorker) => {
      toast("A new version of the app is ready", {
        duration: Infinity,
        action: { label: "Update", onClick: () => worker.postMessage({ type: "SKIP_WAITING" }) },
      });
    };

    navigator.serviceWorker
      .register("/sw.js", { scope: "/" })
      .then((reg) => {
        if (reg.waiting && navigator.serviceWorker.controller) offerUpdate(reg.waiting);
        reg.addEventListener("updatefound", () => {
          const next = reg.installing;
          next?.addEventListener("statechange", () => {
            if (next.state === "installed" && navigator.serviceWorker.controller) offerUpdate(next);
          });
        });
        // check for updates when the app comes back to the foreground
        document.addEventListener("visibilitychange", () => {
          if (document.visibilityState === "visible") reg.update().catch(() => {});
        });
      })
      .catch(() => {});
  }, []);

  return null;
}
