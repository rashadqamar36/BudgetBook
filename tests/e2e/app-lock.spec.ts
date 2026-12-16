import { expect, test, type Page } from "@playwright/test";
import { signUpPath } from "./support/invite";

/**
 * Phase 9: the optional app lock. A PIN guards the app on this device; wrong PINs
 * run out and the account password takes over; Face ID / Touch ID can unlock it
 * (tested with Chromium's virtual authenticator).
 */

const PIN = "480913";
// WebAuthn needs a domain name, not an IP address, as the site it belongs to
test.use({ baseURL: "http://localhost:3000" });
const visible = (page: Page, name: string) => page.getByRole("link", { name }).filter({ visible: true }).first();

async function enterPin(page: Page, pin: string) {
  const lock = page.getByTestId("lock-screen");
  // a PIN of the saved length is checked as soon as it is complete
  await lock.getByLabel("PIN").fill(pin);
  // done once the field is cleared (wrong PIN) or the lock screen is gone
  await expect.poll(async () => ((await lock.count()) === 0 ? "" : await lock.getByLabel("PIN").inputValue().catch(() => ""))).toBe("");
}

test("app lock with a PIN, a lockout, and Face ID / Touch ID", async ({ page, browserName }) => {
  const username = `e2e-lock-${Date.now()}-${browserName}`;
  await page.goto(await signUpPath());
  await page.getByLabel("Username").fill(username);
  await page.getByLabel("PIN", { exact: true }).fill(PIN);
  await page.getByLabel("Confirm PIN").fill(PIN);
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page).toHaveURL(/\/dashboard\/$/);

  // Turn it on; trivial PINs are refused
  await visible(page, "Settings").click();
  await page.getByRole("button", { name: "Set a PIN" }).click();
  await page.getByLabel("New PIN (4 to 6 digits)").fill("1234");
  await page.getByLabel("Enter it again").fill("1234");
  await page.getByRole("button", { name: "Turn on app lock" }).click();
  await expect(page.getByText("Avoid a run like 1234.")).toBeVisible();
  await page.getByLabel("New PIN (4 to 6 digits)").fill("2580");
  await page.getByLabel("Enter it again").fill("2580");
  await page.getByRole("button", { name: "Turn on app lock" }).click();
  await expect(page.getByText("App lock is on")).toBeVisible();

  // Opening the app again asks for the PIN, and nothing of the app is on the page
  await page.reload();
  const lock = page.getByTestId("lock-screen");
  await expect(lock).toBeVisible();
  await expect(page.getByRole("link", { name: "Accounts" })).toHaveCount(0);
  await enterPin(page, "1111");
  await expect(lock).toContainText("Wrong PIN. 4 tries left");
  // the keypad works too, and a 4-digit PIN unlocks as soon as it is complete
  for (const d of ["2", "5", "8", "0"]) await lock.getByRole("button", { name: d, exact: true }).click();
  await expect(lock).toBeHidden();
  await expect(page.getByRole("heading", { name: "Settings" })).toBeVisible();

  // "Lock now", then five wrong PINs: the password is needed
  await page.getByRole("button", { name: "Lock now" }).click();
  await expect(lock).toBeVisible();
  for (let i = 0; i < 5; i++) await enterPin(page, "9999");
  await expect(page).toHaveURL(/\/sign-in\/\?locked=1/);
  await expect(page.getByText("For your security, sign in with your username and PIN to unlock BudgetBook.")).toBeVisible();
  await page.getByLabel("Username").fill(username);
  await page.getByLabel("PIN", { exact: true }).fill(PIN);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).toHaveURL(/\/dashboard\/$/);
  await expect(lock).toHaveCount(0);

  // the PIN is still on, and works after a reload
  await page.reload();
  await enterPin(page, "2580");
  await expect(lock).toBeHidden();

  if (browserName === "chromium") {
    // Face ID / Touch ID: a virtual platform authenticator that verifies the user
    const cdp = await page.context().newCDPSession(page);
    await cdp.send("WebAuthn.enable");
    await cdp.send("WebAuthn.addVirtualAuthenticator", {
      options: { protocol: "ctap2", transport: "internal", hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true },
    });
    await page.reload();
    await enterPin(page, "2580");
    await visible(page, "Settings").click();
    // the box ticks once the passkey is made
    await page.getByLabel("Unlock with Face ID or Touch ID").click();
    await expect(page.getByLabel("Unlock with Face ID or Touch ID")).toBeChecked();
    await expect(page.getByText("Face ID / Touch ID can unlock the app")).toBeVisible();
    await page.reload();
    await page.getByRole("button", { name: "Unlock with Face ID or Touch ID" }).click();
    await expect(lock).toBeHidden();
  }

  // turning it off needs the current PIN
  await visible(page, "Settings").click();
  await page.getByRole("button", { name: "Turn off", exact: true }).click();
  await page.getByLabel("Current PIN").fill("1111");
  await page.getByRole("button", { name: "Turn off app lock" }).click();
  await expect(page.getByText("That is not your current PIN.")).toBeVisible();
  await page.getByLabel("Current PIN").fill("2580");
  await page.getByRole("button", { name: "Turn off app lock" }).click();
  await expect(page.getByText("App lock is off")).toBeVisible();
  await page.reload();
  await expect(page.getByRole("heading", { name: "Settings" })).toBeVisible();
  await expect(lock).toHaveCount(0);
});
