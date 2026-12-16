import { readFileSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";
import { signUpPath } from "./support/invite";

/**
 * Phase 9: every screen fits phones from the smallest iPhone to tablets and
 * desktop with no sideways scrolling, and the app has what iPhone needs to be
 * installed from Safari and open offline.
 */

const PIN = "480913";
const visible = (page: Page, name: string) => page.getByRole("link", { name }).filter({ visible: true }).first();

const SIZES = [
  { name: "iPhone SE", width: 320, height: 568 },
  { name: "iPhone 13 mini", width: 375, height: 812 },
  { name: "iPhone 15", width: 393, height: 852 },
  { name: "iPhone 15 Pro Max", width: 430, height: 932 },
  { name: "iPad mini", width: 768, height: 1024 },
  { name: "iPad Air", width: 820, height: 1180 },
  { name: "Desktop", width: 1440, height: 900 },
];
const SCREENS = [
  "/dashboard/", "/accounts/", "/transactions/", "/budgets/", "/budgets/?tab=recurring",
  "/reports/", "/settings/", "/settings/categories/", "/settings/import/",
];

/** Elements wider than the screen, if any (by tag and class, for the failure message). */
function overflow(page: Page) {
  return page.evaluate(() => {
    const width = document.documentElement.clientWidth;
    const page = document.documentElement.scrollWidth;
    const wide = [...document.querySelectorAll("body *")]
      .filter((el) => {
        const r = el.getBoundingClientRect();
        if (r.width === 0 || r.right <= width + 1) return false;
        // inside something that scrolls sideways on purpose (tables, chip rows)
        for (let p = el.parentElement; p; p = p.parentElement) {
          const s = getComputedStyle(p);
          if ((s.overflowX === "auto" || s.overflowX === "scroll" || s.overflowX === "hidden") && p.getBoundingClientRect().right <= width + 1) return false;
        }
        return getComputedStyle(el).position !== "fixed" || r.left < width;
      })
      .slice(0, 3)
      .map((el) => `${el.tagName.toLowerCase()}.${String(el.className).split(" ").slice(0, 3).join(".")}`);
    // nothing too wide, yet the page scrolls: name what overflows inside itself (for the failure message)
    if (page > width && wide.length === 0) {
      wide.push(...[...document.querySelectorAll("body *")]
        .filter((el) => el.scrollWidth > el.clientWidth + 1 && el.getBoundingClientRect().right + el.scrollWidth - el.clientWidth > width + 1)
        .slice(0, 3)
        .map((el) => `inner overflow: ${el.tagName.toLowerCase()}.${String(el.className).split(" ").slice(0, 3).join(".")}`));
    }
    return { scroll: page - width, wide };
  });
}

test("every screen fits phones, tablets and desktop", async ({ page, browserName }) => {
  test.setTimeout(180_000);
  await page.goto(await signUpPath());
  await page.getByLabel("Username").fill(`e2e-fit-${Date.now()}-${browserName}`);
  await page.getByLabel("PIN", { exact: true }).fill(PIN);
  await page.getByLabel("Confirm PIN").fill(PIN);
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page).toHaveURL(/\/dashboard\/$/);

  // some real content with long names and large amounts
  await visible(page, "Accounts").click();
  await page.getByRole("button", { name: "Add account" }).first().click();
  const sheet = page.getByRole("dialog", { name: "Add account" });
  await sheet.getByLabel("Account title").fill("Meezan Bank Current Account Salary");
  await sheet.getByLabel("Amount").fill("12345678.90");
  await sheet.getByRole("button", { name: "Add account" }).click();
  const quick = page.getByRole("dialog", { name: "Quick add" });
  await quick.getByLabel("Amount").fill("987654.32");
  await quick.getByLabel("Category", { exact: true }).selectOption({ label: "House Maintenance" });
  await quick.getByLabel("Description").fill("Kitchen renovation, cabinets and plumbing");
  await quick.getByRole("button", { name: "Save expense" }).click();
  await expect(quick).toBeHidden();

  for (const size of SIZES) {
    await page.setViewportSize({ width: size.width, height: size.height });
    for (const path of SCREENS) {
      await page.goto(path);
      await expect(page.locator("main")).toBeVisible();
      await page.waitForTimeout(150);
      const result = await overflow(page);
      expect(result, `${size.name} ${path}`).toEqual({ scroll: 0, wide: [] });
    }
    // phones get the bottom bar, wider screens the sidebar
    const bottomBar = page.getByRole("navigation").filter({ has: page.getByRole("link", { name: "Home" }) }).last();
    if (size.width < 768) await expect(bottomBar).toBeVisible();
  }
});

test("installs on iPhone and opens offline", async ({ page, request }) => {
  await page.goto("/sign-in/");
  const head = page.locator("head");
  await expect(head.locator('meta[name="viewport"]')).toHaveAttribute("content", /viewport-fit=cover/);
  await expect(head.locator('meta[name="mobile-web-app-capable"], meta[name="apple-mobile-web-app-capable"]').first()).toHaveAttribute("content", "yes");
  await expect(head.locator('meta[name="apple-mobile-web-app-title"]')).toHaveAttribute("content", "BudgetBook");
  await expect(head.locator('link[rel="apple-touch-icon"]')).toHaveAttribute("href", /apple-touch-icon\.png/);
  expect(await head.locator('link[rel="apple-touch-startup-image"]').count()).toBeGreaterThanOrEqual(10);
  expect(await head.locator('meta[name="theme-color"]').count()).toBe(2); // light and dark

  const manifest = await (await request.get("/manifest.webmanifest")).json();
  expect(manifest).toMatchObject({ display: "standalone", start_url: "/dashboard/", scope: "/", name: "BudgetBook" });
  for (const icon of manifest.icons) {
    const res = await request.get(icon.src);
    expect(res.ok(), icon.src).toBe(true);
    const png = await res.body();
    const [w, h] = [png.readUInt32BE(16), png.readUInt32BE(20)];
    expect(`${w}x${h}`, icon.src).toBe(icon.sizes);
  }
  const touch = await (await request.get("/icons/apple-touch-icon.png")).body();
  expect([touch.readUInt32BE(16), touch.readUInt32BE(20)]).toEqual([180, 180]);
  for (const href of await head.locator('link[rel="apple-touch-startup-image"]').evaluateAll((ls) => ls.map((l) => l.getAttribute("href")!))) {
    expect((await request.get(href)).ok(), href).toBe(true);
  }

  // the service worker takes over and has the screens and the offline page cached
  const cached = await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
    const names = await caches.keys();
    const urls: string[] = [];
    for (const n of names) for (const r of await (await caches.open(n)).keys()) urls.push(new URL(r.url).pathname);
    return urls;
  });
  for (const path of ["/dashboard/", "/transactions/", "/reports/", "/settings/", "/offline/"]) {
    expect(cached.some((u) => u === path || u === `${path}index.html`), path).toBe(true);
  }

  // safe areas: the notch and home indicator never cover content
  const css = readFileSync("src/app/globals.css", "utf8");
  for (const side of ["top", "bottom", "left", "right"]) expect(css).toContain(`env(safe-area-inset-${side})`);
});
