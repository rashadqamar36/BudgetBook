import { readFile } from "node:fs/promises";
import { expect, test, type Download, type Page } from "@playwright/test";
import { signUpPath } from "./support/invite";
import { strFromU8, unzipSync } from "fflate";

/**
 * Phase 7 gate: reports built from the real ledger (transfers and card payments
 * are not income or spending, a card purchase counts once), and PDF, Excel and
 * CSV exports with the same numbers.
 */

const PIN = "480913";
const visible = (page: Page, name: string) => page.getByRole("link", { name }).filter({ visible: true }).first();
const figure = (page: Page, label: string) => page.locator(`[data-testid="report-figure"][data-label="${label}"]`);

async function save(page: Page, dialog: string, button: string) {
  const sheet = page.getByRole("dialog", { name: dialog });
  await sheet.getByRole("button", { name: button }).click();
  await expect(sheet).toBeHidden();
}

async function download(page: Page, label: string): Promise<{ download: Download; body: Buffer }> {
  const [d] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: `Export ${label}` }).click()]);
  const path = await d.path();
  return { download: d, body: await readFile(path) };
}

test("reports and exports match the ledger", async ({ page, browserName }) => {
  const username = `e2e-reports-${Date.now()}-${browserName}`;
  await page.goto(await signUpPath());
  await page.getByLabel("Username").fill(username);
  await page.getByLabel("PIN", { exact: true }).fill(PIN);
  await page.getByLabel("Confirm PIN").fill(PIN);
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page).toHaveURL(/\/dashboard\/$/);
  await expect(page.getByRole("link", { name: "Sync status" }).filter({ visible: true }).first()).toContainText("Synced", { timeout: 20_000 });

  // A bank account, a wallet and a card with a purchase on it
  await visible(page, "Accounts").click();
  for (const [type, name, amount] of [["Bank account", "Meezan Current", "100000"], ["Cash wallet", "Wallet", "1000"]]) {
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
  await quick.getByLabel("Amount").fill("12000");
  await quick.getByLabel("Category", { exact: true }).selectOption({ label: "Shopping" });
  await save(page, "Quick add", "Save card purchase");

  // Salary, school fees, a transfer and a card payment
  await page.getByRole("button", { name: "Quick add" }).filter({ visible: true }).first().click();
  await quick.getByRole("tab", { name: "Income" }).click();
  await quick.getByLabel("Amount").fill("200000");
  await quick.getByLabel("Received into").selectOption({ label: "Meezan Current" });
  await quick.getByLabel("Category", { exact: true }).selectOption({ label: "Salary" });
  await quick.getByRole("button", { name: "Save and add another" }).click();
  await expect(quick.getByLabel("Amount")).toHaveValue("");
  await quick.getByRole("tab", { name: "Expense" }).click();
  await quick.getByLabel("Amount").fill("30000");
  await quick.getByLabel("Paid from").selectOption({ label: "Meezan Current" });
  await quick.getByLabel("Category", { exact: true }).selectOption({ label: "Education" });
  await quick.getByRole("button", { name: "Save and add another" }).click();
  await expect(quick.getByLabel("Amount")).toHaveValue("");
  await quick.getByRole("tab", { name: "Transfer" }).click();
  await quick.getByLabel("Amount").fill("5000");
  await quick.getByLabel("From").selectOption({ label: "Meezan Current" });
  await quick.getByLabel("To").selectOption({ label: "Wallet" });
  await save(page, "Quick add", "Save transfer");

  await visible(page, "Accounts").click();
  await page.getByRole("link", { name: /HBL Visa/ }).click();
  await page.getByRole("button", { name: "Pay card" }).click();
  await quick.getByLabel("Amount").fill("2000");
  await quick.getByLabel("Paid from").selectOption({ label: "Meezan Current" });
  await save(page, "Quick add", "Save card payment");

  // ---- Monthly summary (the default) ----------------------------------------
  await visible(page, "Reports").click();
  await expect(page).toHaveURL(/\/reports\/$/);
  await expect(page.getByTestId("report-title")).toHaveText("Monthly summary");
  await expect(figure(page, "Income")).toHaveText("Rs. 200,000.00");
  await expect(figure(page, "Spending")).toHaveText("Rs. 42,000.00"); // school fees + card purchase, not the payment or transfer
  await expect(figure(page, "Saved")).toHaveText("Rs. 158,000.00");
  await expect(figure(page, "Savings rate")).toHaveText("79.0%");
  // 101,000 + 200,000 - 30,000 - 12,000 (card purchase; the payment and transfer move money)
  await expect(figure(page, "Net worth at month end")).toHaveText("Rs. 259,000.00");
  await expect(page.getByTestId("report-table").nth(1)).toContainText("Education");
  await expect(page.getByTestId("report-table").nth(1)).toContainText("Shopping");

  // ---- Exports ---------------------------------------------------------------
  const csv = await download(page, "CSV");
  expect(csv.download.suggestedFilename()).toMatch(/^budgetbook-monthly-summary-[a-z]+-\d{4}\.csv$/);
  const csvText = csv.body.toString("utf8");
  expect(csvText.charCodeAt(0)).toBe(0xfeff);
  expect(csvText).toContain("Spending,42000.00,");
  expect(csvText).toContain("Total,,42000.00,1");

  const xlsx = await download(page, "Excel");
  expect(xlsx.download.suggestedFilename()).toMatch(/\.xlsx$/);
  const files = unzipSync(new Uint8Array(xlsx.body));
  expect(strFromU8(files["xl/workbook.xml"])).toContain('name="Summary"');
  expect(strFromU8(files["xl/worksheets/sheet1.xml"])).toContain("<v>42000</v>");

  const pdf = await download(page, "PDF");
  expect(pdf.download.suggestedFilename()).toMatch(/\.pdf$/);
  expect(pdf.body.subarray(0, 5).toString()).toBe("%PDF-");
  expect(pdf.body.length).toBeGreaterThan(2_000);

  // The export toasts sit at the top of a phone screen, over the report tabs, and a
  // tap that lands on one keeps it open. Close them before using the tabs.
  // Earlier saves leave toasts queued too; only the ones on screen can get in the way.
  const toasts = page.locator('[data-sonner-toast][data-visible="true"]:not([data-removed="true"])');
  for (let i = 0; i < 20 && (await toasts.count()) > 0; i++) {
    await toasts.first().getByRole("button", { name: "Close toast" }).click({ force: true }).catch(() => {});
    await page.waitForTimeout(100);
  }
  await expect(toasts).toHaveCount(0, { timeout: 10_000 });

  // ---- Other reports ---------------------------------------------------------
  const tab = (name: string) => page.getByRole("tab", { name, exact: true }).click();
  await tab("Categories");
  await expect(page.getByTestId("report-title")).toHaveText("Spending by category");
  await expect(figure(page, "Largest")).toHaveText("Education");

  await tab("Balances");
  await expect(figure(page, "Assets")).toHaveText("Rs. 269,000.00"); // 263,000 bank + 6,000 wallet
  await expect(figure(page, "Liabilities")).toHaveText("Rs. 10,000.00");
  await expect(figure(page, "Net worth")).toHaveText("Rs. 259,000.00");

  await tab("Cards");
  await expect(figure(page, "Owed on cards")).toHaveText("Rs. 10,000.00");
  await expect(figure(page, "Utilization")).toHaveText("10.0%");

  await tab("Annual");
  await expect(figure(page, "Spending")).toHaveText("Rs. 42,000.00");

  await tab("Daily");
  await expect(figure(page, "Income")).toHaveText("Rs. 200,000.00");

  await tab("Savings");
  await expect(figure(page, "Saved in 12 months")).toHaveText("Rs. 158,000.00");

  await tab("Net worth");
  await expect(figure(page, "Net worth")).toHaveText("Rs. 259,000.00");

  // The choice is remembered when coming back
  await visible(page, "Accounts").click();
  await visible(page, "Reports").click();
  await expect(page.getByTestId("report-title")).toHaveText("Net worth history");
});
