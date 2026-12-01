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

/** Only paths inside the app are opened from a notification. */
function appPath(url: unknown): string {
  return typeof url === "string" && url.startsWith("/") && !url.startsWith("//") ? url : "/dashboard/";
}

// Web Push reminders: bills due, card payments due, budgets near or over the limit.
// Sent by the send-reminders Edge Function (supabase/functions/send-reminders).
self.addEventListener("push", (event) => {
  const data = (() => {
    try {
      return event.data?.json() ?? {};
    } catch {
      return {};
    }
  })() as { title?: string; body?: string; url?: string; tag?: string };
  event.waitUntil(
    self.registration.showNotification(data.title ?? "BudgetBook", {
      body: data.body,
      icon: "/icons/icon-192.png",
      badge: "/icons/icon-192.png",
      tag: data.tag,
      data: { url: appPath(data.url) },
    }),
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const url = appPath(event.notification.data?.url);
  event.waitUntil(
    (async () => {
      const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
      const open = windows[0] as WindowClient | undefined;
      if (open) {
        await open.focus();
        await open.navigate(url).catch(() => undefined);
        return;
      }
      await self.clients.openWindow(url);
    })(),
  );
});

serwist.addEventListeners();
