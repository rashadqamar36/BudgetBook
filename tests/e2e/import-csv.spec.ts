import { expect, test, type Page } from "@playwright/test";
import { signUpPath } from "./support/invite";

/**
 * Phase 9: importing statements saved as CSV. A bank statement with money out / money
 * in columns, then the same file again (nothing is added), then the card statement
 * whose payment is already in from the bank side (flagged, not counted twice), and
 * undoing an import. Figures are checked in the reports.
 */

const PIN = "480913";
const visible = (page: Page, name: string) => page.getByRole("link", { name }).filter({ visible: true }).first();
const synced = (page: Page) => expect(page.getByRole("link", { name: "Sync status" }).filter({ visible: true }).first()).toContainText("Synced", { timeout: 30_000 });
const figure = (page: Page, label: string) => page.locator(`[data-testid="report-figure"][data-label="${label}"]`);

/** Today on the person's clock (Asia/Karachi), as a statement would print it. */
const today = (() => {
  const [y, m, d] = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Karachi" }).format(new Date()).split("-");
  return `${d}/${m}/${y}`;
})();

const BANK = [
  "Txn Date,Narration,Cheque No,Debit,Credit,Balance",
  `${today},SALARY NOVEMBER,,,"150,000.00","250,000.00"`,
  `${today},IMTIAZ SUPERMARKET,,"5,000.00",,"245,000.00"`,
  `${today},HBL CARD PAYMENT,,"20,000.00",,"225,000.00"`,
  ",Closing balance,,,,\"225,000.00\"",
].join("\r\n");

const CARD = ["Date,Description,Amount", `${today},DARAZ.PK,3000`, `${today},PAYMENT RECEIVED - THANK YOU,-20000`].join("\n");

async function openImport(page: Page, account: string, name: string, csv: string) {
  await visible(page, "Settings").click();
  await page.getByRole("link", { name: /Import a statement/ }).click();
  await page.getByLabel("Account").selectOption({ label: account });
  await page.getByLabel("CSV file").setInputFiles({ name, mimeType: "text/csv", buffer: Buffer.from(csv) });
  await expect(page.getByTestId("import-rows")).toBeVisible();
}

test("import bank and card statements without duplicates or double counting", async ({ page, browserName }) => {
  test.setTimeout(120_000);
  await page.goto(await signUpPath());
  await page.getByLabel("Username").fill(`e2e-import-${Date.now()}-${browserName}`);
  await page.getByLabel("PIN", { exact: true }).fill(PIN);
  await page.getByLabel("Confirm PIN").fill(PIN);
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page).toHaveURL(/\/dashboard\/$/);

  await visible(page, "Accounts").click();
  await page.getByRole("button", { name: "Add account" }).first().click();
  const sheet = page.getByRole("dialog", { name: "Add account" });
  await sheet.getByLabel("Type").selectOption({ label: "Bank account" });
  await sheet.getByLabel("Account title").fill("Meezan Current");
  await sheet.getByLabel("Amount").fill("100000");
  await sheet.getByRole("button", { name: "Add account" }).click();
  await expect(page.getByRole("dialog", { name: "Quick add" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toBeHidden();
  await page.getByRole("button", { name: "Add account" }).first().click();
  await sheet.getByLabel("Type").selectOption({ label: "Credit card" });
  await sheet.getByLabel("Name", { exact: true }).fill("HBL Visa");
  await sheet.getByLabel("Billing (statement) day").fill("20");
  await sheet.getByLabel("Payment due day").fill("8");
  await sheet.getByRole("button", { name: "Add account" }).click();
  await expect(page.getByRole("dialog", { name: "Quick add" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toBeHidden();

  // ---- the bank statement: columns are guessed from the headings ----
  await openImport(page, "Meezan Current", "meezan-nov.csv", BANK);
  await expect(page.getByLabel("Money out (debit)")).toHaveValue("3");
  await expect(page.getByLabel("Money in (credit)")).toHaveValue("4");
  const rows = page.getByTestId("import-row");
  await expect(rows).toHaveCount(4);
  await expect(rows.nth(3)).toContainText("Left out: Not a transaction");
  await page.getByLabel("Category for row 2").selectOption({ label: "Salary" });
  await page.getByLabel("Category for row 3").selectOption({ label: "Grocery" });
  // the card payment moves money to the card: not spending
  await page.getByLabel("What row 4 is").selectOption({ label: "Card payment" });
  await expect(page.getByRole("button", { name: "Import 3 transactions" })).toBeDisabled();
  await expect(rows.nth(2)).toContainText("Choose the card.");
  await page.getByLabel("Other account for row 4").selectOption({ label: "HBL Visa" });
  await expect(page.getByTestId("import-summary")).toHaveText("3 to import · 1 left out");
  await page.getByRole("button", { name: "Import 3 transactions" }).click();
  await expect(page.getByText("Imported 3 transactions")).toBeVisible();
  await synced(page);

  // ---- the same file again: nothing new ----
  await page.getByLabel("CSV file").setInputFiles({ name: "meezan-nov.csv", mimeType: "text/csv", buffer: Buffer.from(BANK) });
  await expect(page.getByTestId("import-summary")).toHaveText("0 to import · 3 already imported · 1 left out");
  await expect(page.getByRole("button", { name: "Import 0 transactions" })).toBeDisabled();
  await page.getByRole("button", { name: "Choose another file" }).click();

  // ---- the card statement: spending is positive, and the payment is already in ----
  await page.getByLabel("Account").selectOption({ label: "HBL Visa" });
  await page.getByLabel("CSV file").setInputFiles({ name: "hbl-visa-nov.csv", mimeType: "text/csv", buffer: Buffer.from(CARD) });
  await page.getByLabel("Money out is shown as").selectOption({ label: "A positive amount (500)" });
  await expect(rows.nth(1)).toContainText("Possible duplicate");
  await expect(page.getByLabel("Import row 3")).not.toBeChecked();
  await page.getByLabel("Category for row 2").selectOption({ label: "Shopping" });
  await expect(page.getByTestId("import-summary")).toHaveText("1 to import · 1 possible duplicate");
  await page.getByRole("button", { name: "Import 1 transaction" }).click();
  await expect(page.getByText("Imported 1 transaction")).toBeVisible();
  await synced(page);

  // ---- the figures: income 150,000; spending 5,000 + 3,000; the payment counted once ----
  await visible(page, "Reports").click();
  await page.getByRole("tab", { name: "Monthly", exact: true }).click();
  await expect(figure(page, "Income")).toHaveText("Rs. 150,000.00");
  await expect(figure(page, "Spending")).toHaveText("Rs. 8,000.00");
  await page.getByRole("tab", { name: "Balances", exact: true }).click();
  // bank 100,000 + 150,000 - 5,000 - 20,000 = 225,000; card paid 20,000, spent 3,000: 17,000 in credit
  await expect(figure(page, "Net worth")).toHaveText("Rs. 242,000.00");

  // ---- undo the card import ----
  await visible(page, "Settings").click();
  await page.getByRole("link", { name: /Import a statement/ }).click();
  const recent = page.getByTestId("recent-imports").getByRole("listitem");
  await expect(recent).toHaveCount(2);
  await recent.filter({ hasText: "hbl-visa-nov.csv" }).getByRole("button", { name: "Undo" }).click();
  await expect(page.getByText("Import undone")).toBeVisible();
  await expect(recent.filter({ hasText: "hbl-visa-nov.csv" })).toContainText("Undone");
  await synced(page);
  await visible(page, "Reports").click();
  await page.getByRole("tab", { name: "Monthly", exact: true }).click();
  await expect(figure(page, "Spending")).toHaveText("Rs. 5,000.00");
});
