import { expect, test, type Page } from "@playwright/test";
import { signUpPath } from "./support/invite";

/**
 * Phase 8 gate: the same transaction's amount is changed on two devices. Neither
 * change is lost: the device that synced second sees both versions in the Sync
 * Center, chooses, and both devices end up with the chosen amount.
 */

const PIN = "480913";
const visible = (page: Page, name: string) => page.getByRole("link", { name }).filter({ visible: true }).first();
const badge = (page: Page) => page.getByRole("link", { name: "Sync status" }).filter({ visible: true }).first();
const synced = (page: Page) => expect(badge(page)).toContainText("Synced", { timeout: 20_000 });

async function editAmount(page: Page, amount: string) {
  await visible(page, "Activity").click();
  await page.getByTestId("transaction-list").getByRole("button", { name: /Lunch/ }).click();
  await page.getByRole("dialog", { name: "Transaction" }).getByRole("button", { name: "Edit" }).click();
  const edit = page.getByRole("dialog", { name: "Edit transaction" });
  await edit.getByLabel("Amount").fill(amount);
  await edit.getByRole("button", { name: "Save changes" }).click();
  await expect(edit).toBeHidden();
}

async function amountShown(page: Page, expected: string) {
  await visible(page, "Activity").click();
  await expect(page.getByTestId("shown-out")).toHaveText(expected);
}

test("an amount changed on two devices waits for the person to choose", async ({ page, context, browser, browserName }) => {
  const username = `e2e-conflict-${Date.now()}-${browserName}`;
  await page.goto(await signUpPath());
  await page.getByLabel("Username").fill(username);
  await page.getByLabel("PIN", { exact: true }).fill(PIN);
  await page.getByLabel("Confirm PIN").fill(PIN);
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page).toHaveURL(/\/dashboard\/$/);
  await synced(page);

  // Device 1: an account and a 1,000 lunch
  await visible(page, "Accounts").click();
  await page.getByRole("button", { name: "Add account" }).first().click();
  const sheet = page.getByRole("dialog", { name: "Add account" });
  await sheet.getByLabel("Account title").fill("Meezan Current");
  await sheet.getByLabel("Amount").fill("100000");
  await sheet.getByRole("button", { name: "Add account" }).click();
  const quick = page.getByRole("dialog", { name: "Quick add" });
  await quick.getByLabel("Amount").fill("1000");
  await quick.getByLabel("Category", { exact: true }).selectOption({ label: "Food" });
  await quick.getByLabel("Description").fill("Lunch");
  await quick.getByRole("button", { name: "Save expense" }).click();
  await expect(quick).toBeHidden();
  await synced(page);

  const other = await browser.newContext();
  try {
    // Device 2 signs in and has the lunch
    const page2 = await other.newPage();
    await page2.goto("/sign-in/");
    await page2.getByLabel("Username").fill(username);
    await page2.getByLabel("PIN", { exact: true }).fill(PIN);
    await page2.getByRole("button", { name: "Sign in" }).click();
    await synced(page2);
    await amountShown(page2, "Rs. 1,000.00");

    // Device 1 loses its connection and changes the amount to 1,500
    await context.setOffline(true);
    await editAmount(page, "1500");
    await expect(badge(page)).toContainText("1 pending");

    // Meanwhile device 2 changes it to 2,000 and syncs
    await editAmount(page2, "2000");
    await synced(page2);

    // Device 1 reconnects: its change is not applied over device 2's, and not lost
    await context.setOffline(false);
    await page.evaluate(() => window.dispatchEvent(new Event("online")));
    await expect(badge(page)).toContainText("Needs attention", { timeout: 20_000 });
    await amountShown(page, "Rs. 2,000.00");

    // The Sync Center shows both versions
    await badge(page).click();
    const conflict = page.getByTestId("conflict");
    await expect(conflict).toHaveCount(1);
    await expect(conflict).toContainText("A transaction was changed on two devices");
    await expect(conflict.getByTestId("conflict-amount")).toHaveText(["Rs. 2,000.00", "Rs. 1,500.00"]);
    await expect(conflict).toContainText("Changed on this device");

    // ...on the other device too, which can tell it came from elsewhere
    await page2.reload();
    await synced(page2).catch(() => {});
    await expect(badge(page2)).toContainText("Needs attention", { timeout: 20_000 });
    await badge(page2).click();
    await expect(page2.getByTestId("conflict")).toContainText("Changed on another device");

    // Device 1 keeps its own amount
    await conflict.getByRole("button", { name: "Use the other version" }).click();
    await expect(conflict).toHaveCount(0);
    await synced(page);
    await amountShown(page, "Rs. 1,500.00");

    // Device 2 follows, and its conflict is gone
    await page2.getByRole("button", { name: "Sync now" }).click();
    await synced(page2);
    await expect(page2.getByTestId("conflict")).toHaveCount(0);
    await amountShown(page2, "Rs. 1,500.00");
  } finally {
    await other.close();
  }
});
