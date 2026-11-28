import { expect, test } from "@playwright/test";

/**
 * Phase 2 gate: sign up, make a change with no connection, see it survive a
 * reload offline, then reach the server when the connection returns.
 */
test("a change made offline syncs when the connection returns", async ({ page, context, browserName }) => {
  const email = `e2e-${Date.now()}-${browserName}@example.com`;
  const password = "Sup3rSecretPass";

  await page.goto("/sign-up/");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password", { exact: true }).fill(password);
  await page.getByLabel("Confirm password").fill(password);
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
  // is offline ("WebKit encountered an internal error"), so there the server is made
  // unreachable instead: the page still has to come back with the unsent change from
  // IndexedDB and nothing from the server.
  if (browserName === "webkit") {
    await context.route("http://127.0.0.1:54321/**", (route) => route.abort("internetdisconnected"));
    await context.setOffline(false);
  }
  await page.reload();
  await expect(page.getByLabel("Your name")).toHaveValue("Offline Tester");
  await expect(page.getByRole("link", { name: "Sync status" }).first()).toContainText("pending");

  await context.unrouteAll();
  await context.setOffline(false);
  await page.evaluate(() => window.dispatchEvent(new Event("online")));
  await expect(page.getByRole("link", { name: "Sync status" }).first()).toContainText("Synced", { timeout: 20_000 });
  await expect(page.getByText("Waiting to sync")).toHaveCount(0);
});
