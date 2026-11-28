/// <reference lib="webworker" />
import { Serwist, type PrecacheEntry } from "serwist";

/**
 * Service worker. It precaches the whole static app (every screen's HTML, scripts,
 * styles, icons) so BudgetBook opens with no connection. It never caches Supabase
 * responses: financial data lives in IndexedDB and moves through the sync engine.
 */
declare const self: ServiceWorkerGlobalScope & { __SW_MANIFEST: (PrecacheEntry | string)[] };

const serwist = new Serwist({
  precacheEntries: self.__SW_MANIFEST,
  precacheOptions: {
    cleanupOutdatedCaches: true,
    // /dashboard/ is served from /dashboard/index.html
    directoryIndex: "index.html",
    ignoreURLParametersMatching: [/.*/],
  },
  skipWaiting: false, // the app asks before switching versions
  clientsClaim: true,
  navigationPreload: false,
  fallbacks: {
    entries: [{ url: "/offline/index.html", matcher: ({ request }) => request.destination === "document" }],
  },
});

self.addEventListener("message", (event) => {
  if (event.data?.type === "SKIP_WAITING") void self.skipWaiting();
});

// Web Push reminders (bills, card due dates) are wired up in Phase 6.
self.addEventListener("push", (event) => {
  const data = (() => {
    try {
      return event.data?.json() ?? {};
    } catch {
      return {};
    }
  })() as { title?: string; body?: string; url?: string };
  event.waitUntil(
    self.registration.showNotification(data.title ?? "BudgetBook", {
      body: data.body,
      icon: "/icons/icon-192.png",
      badge: "/icons/icon-192.png",
      data: { url: data.url ?? "/dashboard/" },
    }),
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const url = (event.notification.data?.url as string) ?? "/dashboard/";
  event.waitUntil(self.clients.openWindow(url));
});

serwist.addEventListeners();
