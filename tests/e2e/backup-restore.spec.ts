import { expect, test, type Browser, type Page } from "@playwright/test";
import { signUpPath } from "./support/invite";

/**
 * Phase 9 gate: back up an account, restore the file into a brand-new account, and
 * get identical balances, net worth, income and spending, also on another device
 * (so the server has every restored row).
 */

const PIN = "480913";
const visible = (page: Page, name: string) => page.getByRole("link", { name }).filter({ visible: true }).first();
const synced = (page: Page) => expect(page.getByRole("link", { name: "Sync status" }).filter({ visible: true }).first()).toContainText("Synced", { timeout: 30_000 });
const figure = (page: Page, label: string) => page.locator(`[data-testid="report-figure"][data-label="${label}"]`);

async function signUp(page: Page, username: string) {
  await page.goto(await signUpPath());
  await page.getByLabel("Username").fill(username);
  await page.getByLabel("PIN", { exact: true }).fill(PIN);
  await page.getByLabel("Confirm PIN").fill(PIN);
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page).toHaveURL(/\/dashboard\/$/);
  await synced(page);
}

/** Every figure of the balances and monthly reports, plus each account's balance. */
async function snapshot(page: Page) {
  await visible(page, "Reports").click();
  const read = async () => Object.fromEntries(await page.getByTestId("report-figure").evaluateAll((els) => els.map((e) => [e.getAttribute("data-label"), e.textContent])));
  await page.getByRole("tab", { name: "Balances", exact: true }).click();
  await expect(figure(page, "Net worth")).not.toHaveText("Rs. 0.00");
  const balances = await read();
  const tables = await page.getByTestId("report-table").allInnerTexts();
  await page.getByRole("tab", { name: "Monthly", exact: true }).click();
  await expect(page.getByTestId("report-title")).toHaveText("Monthly summary");
  const monthly = await read();
  return { balances, tables, monthly };
}

async function signIn(browser: Browser, username: string) {
  const context = await browser.newContext();
  const page = await context.newPage();
  await page.goto("/sign-in/");
  await page.getByLabel("Username").fill(username);
  await page.getByLabel("PIN", { exact: true }).fill(PIN);
  await page.getByRole("button", { name: "Sign in" }).click();
  await synced(page);
  return { context, page };
}

test("a backup restored into a new account gives identical balances", async ({ page, browser, browserName }) => {
  test.setTimeout(120_000);
  const stamp = `${Date.now()}-${browserName}`;
  await signUp(page, `e2e-backup-a-${stamp}`);

  // ---- Account A: a bank account, a wallet, a card, and a month of activity ----
  await visible(page, "Accounts").click();
  for (const [type, name, amount] of [["Bank account", "Meezan Current", "100000"], ["Cash wallet", "Wallet", "2500"]]) {
    await page.getByRole("button", { name: "Add account" }).first().click();
    const sheet = page.getByRole("dialog", { name: "Add account" });
    await sheet.getByLabel("Type").selectOption({ label: type });
    await sheet.getByLabel("Account title").fill(name);
    await sheet.getByLabel("Amount").fill(amount);
    await sheet.getByRole("button", { name: "Add account" }).click();
    await expect(page.getByRole("dialog", { name: "Quick add" })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog")).toBeHidden();
  }
  await page.getByRole("button", { name: "Add account" }).first().click();
  const cardSheet = page.getByRole("dialog", { name: "Add account" });
  await cardSheet.getByLabel("Type").selectOption({ label: "Credit card" });
  await cardSheet.getByLabel("Name", { exact: true }).fill("HBL Visa");
  await cardSheet.getByLabel("Credit limit (optional)").fill("100000");
  await cardSheet.getByLabel("Billing (statement) day").fill("20");
  await cardSheet.getByLabel("Payment due day").fill("8");
  await cardSheet.getByRole("button", { name: "Add account" }).click();
  const quick = page.getByRole("dialog", { name: "Quick add" });
  await quick.getByLabel("Amount").fill("12345.67");
  await quick.getByLabel("Category", { exact: true }).selectOption({ label: "Shopping" });
  await quick.getByRole("button", { name: "Save and add another" }).click();
  await expect(quick.getByLabel("Amount")).toHaveValue("");

  await quick.getByRole("tab", { name: "Income" }).click();
  await quick.getByLabel("Amount").fill("185000");
  await quick.getByLabel("Received into").selectOption({ label: "Meezan Current" });
  await quick.getByLabel("Category", { exact: true }).selectOption({ label: "Salary" });
  await quick.getByRole("button", { name: "Save and add another" }).click();
  await expect(quick.getByLabel("Amount")).toHaveValue("");
  await quick.getByRole("tab", { name: "Expense" }).click();
  await quick.getByLabel("Amount").fill("850.50");
  await quick.getByLabel("Paid from").selectOption({ label: "Wallet" });
  await quick.getByLabel("Category", { exact: true }).selectOption({ label: "Fuel" });
  await quick.getByRole("button", { name: "Save and add another" }).click();
  await expect(quick.getByLabel("Amount")).toHaveValue("");
  await quick.getByRole("tab", { name: "Transfer" }).click();
  await quick.getByLabel("Amount").fill("7000");
  await quick.getByLabel("From").selectOption({ label: "Meezan Current" });
  await quick.getByLabel("To").selectOption({ label: "Wallet" });
  await quick.getByRole("button", { name: "Save and add another" }).click();
  await expect(quick.getByLabel("Amount")).toHaveValue("");
  await quick.getByRole("tab", { name: "Card payment" }).click();
  await quick.getByLabel("Amount").fill("5000");
  await quick.getByRole("button", { name: /Save card payment/ }).click();
  await expect(quick).toBeHidden();
  await synced(page);
  const original = await snapshot(page);
  expect(original.balances["Net worth"]).toBe("Rs. 274,303.83"); // 102,500 + 185,000 - 12,345.67 - 850.50

  // ---- Download the backup ----
  await visible(page, "Settings").click();
  const [download] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "Download backup" }).click()]);
  expect(download.suggestedFilename()).toMatch(/^budgetbook-backup-\d{4}-\d{2}-\d{2}\.json$/);
  const file = await download.path();

  // ---- Account B: brand new; restore the file ----
  const b = await browser.newContext();
  try {
    const pageB = await b.newPage();
    const usernameB = `e2e-backup-b-${stamp}`;
    await signUp(pageB, usernameB);
    await visible(pageB, "Settings").click();
    await pageB.getByLabel("Backup file").setInputFiles(file);
    await expect(pageB.getByTestId("restore-plan")).toContainText("3 accounts, 7 transactions");
    await pageB.getByRole("button", { name: "Restore", exact: true }).click();
    await expect(pageB.getByTestId("restore-plan")).toBeHidden({ timeout: 30_000 });
    await synced(pageB);
    expect(await snapshot(pageB)).toEqual(original);

    // a second device of B pulls everything from the server: still identical
    const other = await signIn(browser, usernameB);
    try {
      expect(await snapshot(other.page)).toEqual(original);
    } finally {
      await other.context.close();
    }

    // restoring again into an account that now has data is refused
    await visible(pageB, "Settings").click();
    await pageB.getByLabel("Backup file").setInputFiles(file);
    await expect(pageB.getByText("Restore works into a new, empty account.")).toBeVisible();
  } finally {
    await b.close();
  }
});
