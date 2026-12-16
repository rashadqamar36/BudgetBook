import { expect, test } from "@playwright/test";
import { signUpPath } from "./support/invite";

/**
 * Phase 2 gate: sign up, make a change with no connection, see it survive a
 * reload offline, then reach the server when the connection returns.
 */
test("a change made offline syncs when the connection returns", async ({ page, context, browserName }) => {
  const username = `e2e-${Date.now()}-${browserName}`;
  const pin = "480913";

  await page.goto(await signUpPath());
  await page.getByLabel("Username").fill(username);
  await page.getByLabel("PIN", { exact: true }).fill(pin);
  await page.getByLabel("Confirm PIN").fill(pin);
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page).toHaveURL(/\/dashboard\/$/);
  await expect(page.getByText(/Good (morning|afternoon|evening)/)).toBeVisible();

  await page.getByRole("link", { name: "Settings" }).first().click();
  await expect(page).toHaveURL(/\/settings\/$/);
  const badge = page.getByRole("link", { name: "Sync status" }).first();
  await expect(badge).toContainText("Synced", { timeout: 20_000 });
  // the profile created by the server has been pulled to the device
  await expect(page.getByRole("radio", { name: /Rs\. 125,000\.00/ })).toBeEnabled();

  // wait until the service worker controls the page so screens open offline
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
    if (!navigator.serviceWorker.controller) {
      await new Promise((r) => navigator.serviceWorker.addEventListener("controllerchange", r, { once: true }));
    }
  });

  await context.setOffline(true);
  await page.getByLabel("Your name").fill("Offline Tester");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(badge).toContainText(/Offline, 1 pending|1 pending/);

  // reload with no network: the app shell comes from the service worker, data from IndexedDB.
  // Playwright's WebKit cannot load any page, service worker included, while the context
  // is offline ("WebKit encountered an internal error"), and its request routing does not
  // see fetches from a page a service worker controls. So on WebKit the page reloads
  // online but every call to the server fails, as it would with no connection: the page
  // must still come back with the unsent change from IndexedDB.
  if (browserName === "webkit") {
    await context.addInitScript((api) => {
      const realFetch = window.fetch.bind(window);
      window.fetch = (input, init) => {
        const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
        if (localStorage.getItem("e2e-server-down") && url.startsWith(api)) return Promise.reject(new TypeError("Load failed"));
        return realFetch(input, init);
      };
    }, new URL(process.env.NEXT_PUBLIC_SUPABASE_URL ?? "http://127.0.0.1:54321").origin);
    await page.evaluate(() => localStorage.setItem("e2e-server-down", "1"));
    await context.setOffline(false);
  }
  await page.reload();
  await expect(page.getByLabel("Your name")).toHaveValue("Offline Tester");
  await expect(page.getByRole("link", { name: "Sync status" }).first()).toContainText("pending");

  await page.evaluate(() => localStorage.removeItem("e2e-server-down"));
  await context.setOffline(false);
  await page.evaluate(() => window.dispatchEvent(new Event("online")));
  await expect(page.getByRole("link", { name: "Sync status" }).first()).toContainText("Synced", { timeout: 20_000 });
  await expect(page.getByText("Waiting to sync")).toHaveCount(0);
});
