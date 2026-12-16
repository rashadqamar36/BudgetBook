import { expect, test, type Page } from "@playwright/test";
import { signUpPath } from "./support/invite";

/**
 * Phase 4 gate: accounts and cards. Balances, available credit, card payments,
 * balance corrections, edits and archiving all agree with the ledger, and the
 * server rebuilds the same numbers after signing out and back in.
 */

const PIN = "480913";

const visible = (page: Page, name: string) => page.getByRole("link", { name }).filter({ visible: true }).first();

async function save(page: Page, dialog: string, button: string) {
  const sheet = page.getByRole("dialog", { name: dialog });
  await sheet.getByRole("button", { name: button }).click();
  await expect(sheet).toBeHidden();
}

test("accounts and credit cards stay in step with the ledger", async ({ page, browserName }) => {
  const username = `e2e-acct-${Date.now()}-${browserName}`;
  await page.goto(await signUpPath());
  await page.getByLabel("Username").fill(username);
  await page.getByLabel("PIN", { exact: true }).fill(PIN);
  await page.getByLabel("Confirm PIN").fill(PIN);
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page).toHaveURL(/\/dashboard\/$/);
  await expect(page.getByRole("link", { name: "Sync status" }).filter({ visible: true }).first()).toContainText("Synced", { timeout: 20_000 });

  // A bank account with every detail
  await visible(page, "Accounts").click();
  await page.getByRole("button", { name: "Add account" }).click();
  let sheet = page.getByRole("dialog", { name: "Add account" });
  await sheet.getByLabel("Account title").fill("Meezan Current");
  await sheet.getByLabel("Bank name (optional)").fill("Meezan Bank");
  await sheet.getByLabel("Last 4 digits (optional)").fill("7788");
  await sheet.getByLabel("Amount").fill("50000");
  await sheet.getByRole("button", { name: "Colour #16a34a" }).click();
  await sheet.getByLabel("Notes (optional)").fill("Salary account");
  await sheet.getByRole("button", { name: "Add account" }).click();
  // the sheet moves on to a first expense; not now
  await expect(page.getByRole("dialog", { name: "Quick add" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toBeHidden();

  // A credit card, then a purchase on it
  await page.getByRole("button", { name: "Add account" }).click();
  sheet = page.getByRole("dialog", { name: "Add account" });
  await sheet.getByLabel("Type").selectOption({ label: "Credit card" });
  await sheet.getByLabel("Name", { exact: true }).fill("HBL Visa");
  await sheet.getByLabel("Card type").selectOption({ label: "Visa" });
  await sheet.getByLabel("Credit limit (optional)").fill("100000");
  await sheet.getByLabel("Billing (statement) day").fill("20");
  await sheet.getByLabel("Payment due day").fill("8");
  await sheet.getByRole("button", { name: "Add account" }).click();
  const quick = page.getByRole("dialog", { name: "Quick add" });
  await quick.getByLabel("Amount").fill("12000");
  await quick.getByLabel("Category", { exact: true }).selectOption({ label: "Shopping" });
  await save(page, "Quick add", "Save card purchase");

  await expect(page.getByTestId("accounts-money-total")).toHaveText("Rs. 50,000.00");
  await expect(page.getByText("Rs. 88,000.00 available of Rs. 100,000.00 (12% used)")).toBeVisible();
  // only the last four digits are ever shown
  await expect(page.getByText("•••• 7788")).toBeVisible();

  // Card page: outstanding, available credit, pay the card in full
  await page.getByRole("link", { name: /HBL Visa/ }).click();
  await expect(page.getByTestId("account-balance")).toHaveText("Rs. 12,000.00");
  await expect(page.getByTestId("card-available")).toHaveText("Rs. 88,000.00");
  await page.getByRole("button", { name: "Pay card" }).click();
  await expect(quick.getByLabel("Amount")).toHaveValue("12000.00");
  await expect(quick.getByLabel("Paid from")).toHaveValue(/.+/);
  await save(page, "Quick add", "Save card payment");
  await expect(page.getByTestId("account-balance")).toHaveText("Rs. 0.00");
  await expect(page.getByTestId("card-available")).toHaveText("Rs. 100,000.00");

  // Bank page: 50,000 - 12,000 paid to the card; correct it to what the bank shows
  await page.getByRole("link", { name: "Accounts", exact: true }).first().click();
  await page.getByRole("link", { name: /Meezan Current/ }).click();
  await expect(page.getByTestId("account-balance")).toHaveText("Rs. 38,000.00");
  await page.getByRole("button", { name: "Correct" }).click();
  const adjust = page.getByRole("dialog", { name: "Correct balance" });
  await adjust.getByLabel("Amount").fill("37500");
  await expect(adjust.getByText("Correction: -Rs. 500.00")).toBeVisible();
  await save(page, "Correct balance", "Save correction");
  await expect(page.getByTestId("account-balance")).toHaveText("Rs. 37,500.00");
  await expect(page.getByTestId("account-history")).toContainText("Balance correction");

  // Edit: the opening balance entry is rewritten, not added again
  await page.getByRole("button", { name: "Edit details" }).click();
  const edit = page.getByRole("dialog", { name: "Edit Meezan Current" });
  await expect(edit.getByLabel("Amount")).toHaveValue("50000.00");
  await edit.getByLabel("Amount").fill("60000");
  await edit.getByLabel("Account title").fill("Meezan Salary");
  await save(page, "Edit Meezan Current", "Save changes");
  await expect(page.getByRole("heading", { name: "Meezan Salary" })).toBeVisible();
  await expect(page.getByTestId("account-balance")).toHaveText("Rs. 47,500.00");

  // Spending counts the card purchase once; the payment and the correction are not spending
  await visible(page, "Home").click();
  await expect(page.getByTestId("period-expense")).toHaveText("Rs. 12,000.00");
  await expect(page.getByTestId("period-income")).toHaveText("Rs. 0.00");
  await expect(page.getByTestId("net-worth")).toHaveText("Rs. 47,500.00");

  // Archive a card with nothing owed
  await visible(page, "Accounts").click();
  await page.getByRole("link", { name: /HBL Visa/ }).click();
  await page.getByRole("button", { name: "Archive" }).click();
  await expect(page.getByText("Archived", { exact: true })).toBeVisible();

  // Round trip through the server
  await expect(page.getByRole("link", { name: "Sync status" }).filter({ visible: true }).first()).toContainText("Synced", { timeout: 20_000 });
  await visible(page, "Settings").click();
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
  await expect(page.getByTestId("net-worth")).toHaveText("Rs. 47,500.00");
  await visible(page, "Accounts").click();
  await expect(page.getByTestId("accounts-money-total")).toHaveText("Rs. 47,500.00");
  await expect(page.getByText("Archived (1)")).toBeVisible();
});
