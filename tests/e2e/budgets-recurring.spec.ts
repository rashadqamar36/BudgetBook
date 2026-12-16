import { expect, test, type Page } from "@playwright/test";
import { signUpPath } from "./support/invite";

/**
 * Phase 6 gate: monthly budgets with alerts, recurring transactions recorded once
 * (automatically or from a reminder), and reminder settings.
 */

const PIN = "480913";
const visible = (page: Page, name: string) => page.getByRole("link", { name }).filter({ visible: true }).first();
const synced = (page: Page) => expect(page.getByRole("link", { name: "Sync status" }).filter({ visible: true }).first()).toContainText("Synced", { timeout: 20_000 });
/** Today on the person's clock (the app's default time zone). */
const today = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Karachi" }).format(new Date());

test("budgets, recurring transactions and reminders", async ({ page, browser, browserName }) => {
  const username = `e2e-budget-${Date.now()}-${browserName}`;
  await page.goto(await signUpPath());
  await page.getByLabel("Username").fill(username);
  await page.getByLabel("PIN", { exact: true }).fill(PIN);
  await page.getByLabel("Confirm PIN").fill(PIN);
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page).toHaveURL(/\/dashboard\/$/);
  await synced(page);

  await visible(page, "Accounts").click();
  await page.getByRole("button", { name: "Add account" }).first().click();
  const accountSheet = page.getByRole("dialog", { name: "Add account" });
  await accountSheet.getByLabel("Type").selectOption({ label: "Bank account" });
  await accountSheet.getByLabel("Account title").fill("Meezan Current");
  await accountSheet.getByLabel("Amount").fill("100000");
  await accountSheet.getByRole("button", { name: "Add account" }).click();
  await expect(page.getByRole("dialog", { name: "Quick add" })).toBeVisible();
  await page.keyboard.press("Escape");

  // ---- Budgets -------------------------------------------------------------
  await visible(page, "Budgets").click();
  await expect(page.getByText(/No budgets for/)).toBeVisible();
  await page.getByRole("button", { name: "Set a budget" }).click();
  const budgetSheet = page.getByRole("dialog", { name: "Set a budget" });
  await budgetSheet.getByLabel("Spending category").selectOption({ label: "Food" });
  await budgetSheet.getByLabel("Amount").fill("10000");
  await budgetSheet.getByRole("radio", { name: "80%" }).click();
  await budgetSheet.getByRole("button", { name: "Set budget" }).click();
  await expect(budgetSheet).toBeHidden();
  await expect(page.getByTestId("budget-allocated")).toHaveText("Rs. 10,000.00");
  await expect(page.getByTestId("budget-spent")).toHaveText("Rs. 0.00");

  // Spending 8,500 on Food crosses the 80% alert: a warning when saving, and on the page
  await page.getByRole("button", { name: "Quick add" }).filter({ visible: true }).first().click();
  const quick = page.getByRole("dialog", { name: "Quick add" });
  await quick.getByLabel("Amount").fill("8500");
  await quick.getByLabel("Category", { exact: true }).selectOption({ label: "Food" });
  await quick.getByRole("button", { name: "Save expense" }).click();
  await expect(quick).toBeHidden();
  await expect(page.getByText("Food budget is at 85%. Rs. 1,500.00 left this month.")).toBeVisible();
  await expect(page.getByTestId("budget-spent")).toHaveText("Rs. 8,500.00");
  await expect(page.getByTestId("budget-remaining")).toHaveText("Rs. 1,500.00");
  await expect(page.getByTestId("budget-alert")).toContainText("Close to the limit: Food (85%)");
  await expect(page.getByTestId("budget-row")).toContainText("85% used, close to the limit");

  // ---- Recurring: "Record it for me" records today's salary once ---------------
  await page.getByRole("tab", { name: "Recurring" }).click();
  await expect(page).toHaveURL(/tab=recurring/);
  await page.getByRole("button", { name: "Add recurring" }).click();
  let ruleSheet = page.getByRole("dialog", { name: "Add recurring" });
  await ruleSheet.getByLabel("Name").fill("Salary");
  await ruleSheet.getByRole("tab", { name: "Income" }).click();
  await ruleSheet.getByLabel("Amount").fill("200000");
  await ruleSheet.getByLabel("Category", { exact: true }).selectOption({ label: "Salary" });
  await ruleSheet.getByLabel("First date").fill(today());
  await expect(ruleSheet.getByTestId("rule-preview")).toContainText("Monthly on the");
  await ruleSheet.getByRole("radio", { name: /Record it for me/ }).click();
  await ruleSheet.getByRole("button", { name: "Add recurring" }).click();
  await expect(ruleSheet).toBeHidden();
  await expect(page.getByText("1 recurring transaction recorded")).toBeVisible();
  await expect(page.getByTestId("rule-row").filter({ hasText: "Salary" })).toContainText("Records");

  // ---- Recurring: "Remind me" shows as due, and is recorded from the form ------
  await page.getByRole("button", { name: "Add", exact: true }).click();
  ruleSheet = page.getByRole("dialog", { name: "Add recurring" });
  await ruleSheet.getByLabel("Name").fill("K-Electric");
  await ruleSheet.getByLabel("Amount").fill("7800");
  await ruleSheet.getByLabel("Category", { exact: true }).selectOption({ label: "Electricity" });
  await ruleSheet.getByLabel("First date").fill(today());
  await ruleSheet.getByRole("button", { name: "Add recurring" }).click();
  await expect(ruleSheet).toBeHidden();
  const due = page.getByTestId("due-list");
  await expect(due).toContainText("K-Electric");
  await expect(due).toContainText("Due today");
  await due.getByRole("button", { name: "Record" }).click();
  const record = page.getByRole("dialog", { name: "Record recurring" });
  await expect(record.getByLabel("Amount")).toHaveValue("7800.00");
  await record.getByLabel("Amount").fill("9150"); // this month's bill was higher
  await record.getByRole("button", { name: "Save expense" }).click();
  await expect(record).toBeHidden();
  await expect(page.getByTestId("due-list")).toBeHidden();

  // ---- Each occurrence exists once, even after a reload and another sync -------
  await synced(page);
  await page.reload();
  await synced(page);
  await visible(page, "Activity").click();
  await expect(page.getByTestId("transaction-list").getByRole("button", { name: /Salary/ })).toHaveCount(1);
  await expect(page.getByTestId("transaction-list").getByRole("button", { name: /K-Electric/ })).toHaveCount(1);
  await expect(page.getByTestId("transaction-list")).toContainText("Rs. 9,150.00");
  await expect(page.getByTestId("shown-in")).toHaveText("Rs. 200,000.00");
  await expect(page.getByTestId("shown-out")).toHaveText("Rs. 17,650.00");

  // A second device signs in: it pulls what was recorded and records nothing again
  const other = await browser.newContext();
  try {
    const page2 = await other.newPage();
    await page2.goto("/sign-in/");
    await page2.getByLabel("Username").fill(username);
    await page2.getByLabel("PIN", { exact: true }).fill(PIN);
    await page2.getByRole("button", { name: "Sign in" }).click();
    await synced(page2);
    await visible(page2, "Activity").click();
    await expect(page2.getByTestId("shown-count")).toHaveText("4 transactions");
    await page2.reload();
    await synced(page2);
    await expect(page2.getByTestId("shown-count")).toHaveText("4 transactions");
  } finally {
    await other.close();
  }

  // ---- Reminder settings -------------------------------------------------------
  await visible(page, "Settings").click();
  const reminders = page.getByTestId("reminders-section");
  await reminders.getByLabel("Remind me").selectOption({ label: "3 days before" });
  await expect(page.getByText("Reminder time saved")).toBeVisible();
  await expect(reminders.getByText("Notifications on this device")).toBeVisible();
  await synced(page);
});
