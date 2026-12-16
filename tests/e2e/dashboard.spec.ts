import { expect, test, type Page } from "@playwright/test";
import { signUpPath } from "./support/invite";

/**
 * Phase 3 gate: every dashboard figure comes from real entries, transfers and card
 * payments are never counted as income or spending, and the server accepts every
 * entry (signing out and back in rebuilds the same numbers from the cloud copy).
 */

const PIN = "480913";

async function syncBadge(page: Page) {
  return page.getByRole("link", { name: "Sync status" }).filter({ visible: true }).first();
}

async function addAccount(page: Page, opts: { type: string; name: string; balance?: string; statementDay?: string; dueDay?: string }) {
  const sheet = page.getByRole("dialog", { name: "Add account" });
  await expect(sheet).toBeVisible();
  await sheet.getByLabel("Type").selectOption({ label: opts.type });
  await sheet.getByLabel(opts.type === "Credit card" ? "Name" : "Account title", { exact: true }).fill(opts.name);
  if (opts.balance) await sheet.getByLabel("Amount").fill(opts.balance);
  if (opts.statementDay) await sheet.getByLabel("Billing (statement) day").fill(opts.statementDay);
  if (opts.dueDay) await sheet.getByLabel("Payment due day").fill(opts.dueDay);
  await sheet.getByRole("button", { name: "Add account" }).click();
  await expect(page.getByRole("dialog", { name: "Quick add" })).toBeVisible();
}

async function quickAdd(page: Page, type: string, amount: string, fields: Record<string, string> = {}) {
  const sheet = page.getByRole("dialog", { name: "Quick add" });
  await sheet.getByRole("tab", { name: type, exact: true }).click();
  await sheet.getByLabel("Amount").fill(amount);
  for (const [label, option] of Object.entries(fields)) {
    await sheet.getByLabel(label, { exact: true }).selectOption({ label: option });
  }
  await sheet.getByRole("button", { name: "Save and add another" }).click();
  await expect(page.getByText(/saved$/).last()).toBeVisible();
  await expect(sheet.getByLabel("Amount")).toHaveValue("");
}

async function expectFigures(page: Page) {
  await expect(page.getByTestId("bank-balance")).toHaveText("Rs. 238,500.00");
  await expect(page.getByTestId("cash-balance")).toHaveText("Rs. 5,000.00");
  await expect(page.getByTestId("card-outstanding")).toHaveText("Rs. 6,000.00");
  await expect(page.getByTestId("total-assets")).toHaveText("Rs. 243,500.00");
  await expect(page.getByTestId("total-liabilities")).toHaveText("Rs. 6,000.00");
  await expect(page.getByTestId("net-worth")).toHaveText("Rs. 237,500.00");
  // salary only: the opening balance is not income
  await expect(page.getByTestId("period-income")).toHaveText("Rs. 150,000.00");
  // groceries + card purchase; the card payment and the transfer are not spending
  await expect(page.getByTestId("period-expense")).toHaveText("Rs. 12,500.00");
  await expect(page.getByTestId("period-savings")).toHaveText("Rs. 137,500.00");
}

test("dashboard figures come from the ledger and survive a round trip to the server", async ({ page, browserName }) => {
  const username = `e2e-dash-${Date.now()}-${browserName}`;
  await page.goto(await signUpPath());
  await page.getByLabel("Username").fill(username);
  await page.getByLabel("PIN", { exact: true }).fill(PIN);
  await page.getByLabel("Confirm PIN").fill(PIN);
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page).toHaveURL(/\/dashboard\/$/);
  // the default categories and the opening-balance account come from the server
  await expect(await syncBadge(page)).toContainText("Synced", { timeout: 20_000 });

  await expect(page.getByRole("heading", { name: "Add your first account" })).toBeVisible();
  await page.getByRole("button", { name: "Add account" }).click();
  await addAccount(page, { type: "Bank account", name: "Meezan Current", balance: "100,000" });

  // the sheet moves straight on to an expense from the new account
  await quickAdd(page, "Expense", "2500", { Category: "Grocery" });
  await quickAdd(page, "Income", "150000", { Category: "Salary" });
  await page.keyboard.press("Escape");

  await page.getByRole("button", { name: "Add", exact: true }).click();
  await addAccount(page, { type: "Credit card", name: "HBL Visa", statementDay: "28", dueDay: "20" });
  await quickAdd(page, "Card purchase", "10000", { Category: "Food" });
  await quickAdd(page, "Card payment", "4000", { "Paid from": "Meezan Current" });
  await page.keyboard.press("Escape");

  await page.getByRole("button", { name: "Add", exact: true }).click();
  await addAccount(page, { type: "Cash wallet", name: "Wallet" });
  await quickAdd(page, "Transfer", "5000", { From: "Meezan Current", To: "Wallet" });
  await page.keyboard.press("Escape");

  await expectFigures(page);
  await expect(page.getByTestId("recent-activity")).toContainText("Meezan Current → Wallet");

  // last month had nothing; the balances shown are as of its last day
  await page.getByRole("button", { name: "Previous period" }).click();
  await expect(page.getByTestId("period-income")).toHaveText("Rs. 0.00");
  await expect(page.getByTestId("net-worth")).toHaveText("Rs. 0.00");
  await page.getByRole("button", { name: "Next period" }).click();
  await expect(page.getByTestId("period-income")).toHaveText("Rs. 150,000.00");

  // Everything reaches the server, and the server accepts it.
  await expect(await syncBadge(page)).toContainText("Synced", { timeout: 20_000 });

  await page.getByRole("link", { name: "Settings" }).filter({ visible: true }).first().click();
  // signing out wipes the device copy and then reloads the sign-in page; wait for that
  // full page load (the client-side redirect before it fires no load event)
  const reloaded = page.waitForEvent("load");
  await page.getByRole("button", { name: "Sign out" }).click();
  await reloaded;
  await expect(page).toHaveURL(/\/sign-in\/$/);
  await page.getByLabel("Username").fill(username);
  await page.getByLabel("PIN", { exact: true }).fill(PIN);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).toHaveURL(/\/dashboard\/$/);
  await expectFigures(page);
});
