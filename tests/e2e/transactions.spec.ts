import { expect, test, type Page } from "@playwright/test";
import { signUpPath } from "./support/invite";

/**
 * Phase 5 gate: income, expenses, transfers and the transaction history. Search,
 * filters, edit, duplicate and delete keep every balance right; transfers never
 * count as income or spending; receipts upload privately and open on another device.
 */

const PIN = "480913";
// a 1x1 PNG
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=", "base64");

const visible = (page: Page, name: string) => page.getByRole("link", { name }).filter({ visible: true }).first();
const synced = (page: Page) => expect(page.getByRole("link", { name: "Sync status" }).filter({ visible: true }).first()).toContainText("Synced", { timeout: 20_000 });

async function save(page: Page, dialog: string, button: string) {
  const sheet = page.getByRole("dialog", { name: dialog });
  await sheet.getByRole("button", { name: button }).click();
  await expect(sheet).toBeHidden();
}

async function addAccount(page: Page, type: string, name: string, amount: string) {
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

async function balanceOf(page: Page, name: string) {
  await visible(page, "Accounts").click();
  await page.getByRole("link", { name: new RegExp(name) }).click();
  return page.getByTestId("account-balance");
}

test("income, spending and transfers: history, search, edit, duplicate, delete and receipts", async ({ page, browser, browserName }) => {
  const username = `e2e-tx-${Date.now()}-${browserName}`;
  await page.goto(await signUpPath());
  await page.getByLabel("Username").fill(username);
  await page.getByLabel("PIN", { exact: true }).fill(PIN);
  await page.getByLabel("Confirm PIN").fill(PIN);
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page).toHaveURL(/\/dashboard\/$/);
  await synced(page);

  await visible(page, "Accounts").click();
  await addAccount(page, "Bank account", "Meezan Current", "100000");
  await addAccount(page, "Cash wallet", "Wallet", "5000");

  // Income with its source
  await page.getByRole("button", { name: "Quick add" }).filter({ visible: true }).first().click();
  const quick = page.getByRole("dialog", { name: "Quick add" });
  await quick.getByRole("tab", { name: "Income" }).click();
  await quick.getByLabel("Amount").fill("200000");
  await quick.getByLabel("Received into").selectOption({ label: "Meezan Current" });
  await quick.getByLabel("Category", { exact: true }).selectOption({ label: "Salary" });
  await quick.getByLabel("Source").fill("Acme Ltd");
  await quick.getByRole("button", { name: "Save and add another" }).click();
  await expect(quick.getByLabel("Amount")).toHaveValue("");

  // An expense from cash in a brand-new category, with a receipt
  await quick.getByRole("tab", { name: "Expense" }).click();
  await quick.getByLabel("Amount").fill("1,250.50");
  await quick.getByLabel("Paid from").selectOption({ label: "Wallet" });
  await expect(quick.getByLabel("Payment method")).toHaveValue("cash");
  await quick.getByRole("button", { name: "New category" }).click();
  await quick.getByLabel("New category name").fill("School fees");
  await quick.getByRole("button", { name: "Add", exact: true }).click();
  await expect(quick.getByLabel("Category", { exact: true }).locator("option:checked")).toHaveText("School fees");
  await quick.getByLabel("Description").fill("Term books");
  await quick.getByRole("button", { name: "Notes and receipt" }).click();
  await quick.getByLabel("Notes (optional)").fill("Paid at the school office");
  await quick.getByLabel("Receipt file").setInputFiles({ name: "receipt.png", mimeType: "image/png", buffer: PNG });
  await expect(quick.getByRole("button", { name: "Remove new receipt" })).toBeVisible();
  await quick.getByRole("button", { name: "Save and add another" }).click();
  await expect(quick.getByLabel("Amount")).toHaveValue("");

  // A transfer with a reference
  await quick.getByRole("tab", { name: "Transfer" }).click();
  await quick.getByLabel("Amount").fill("10000");
  await quick.getByLabel("From").selectOption({ label: "Meezan Current" });
  await quick.getByLabel("To").selectOption({ label: "Wallet" });
  // still open from the expense
  await expect(quick.getByRole("button", { name: "Reference and notes" })).toHaveAttribute("aria-expanded", "true");
  await quick.getByLabel("Reference (optional)").fill("FT-123");
  await save(page, "Quick add", "Save transfer");

  // History: two opening balances and three transactions; only income and spending add up
  await visible(page, "Activity").click();
  const list = page.getByTestId("transaction-list");
  await expect(list.getByRole("button")).toHaveCount(5);
  await expect(page.getByTestId("shown-in")).toHaveText("Rs. 200,000.00");
  await expect(page.getByTestId("shown-out")).toHaveText("Rs. 1,250.50");

  const search = page.getByLabel("Search transactions");
  await search.fill("acme");
  await expect(list.getByRole("button")).toHaveCount(1);
  await search.fill("1,250.50");
  await expect(list.getByRole("button")).toHaveCount(1);
  await search.fill("school");
  await expect(list.getByRole("button")).toHaveCount(1);
  await search.fill("ft-123");
  await expect(list.getByRole("button")).toHaveCount(1);
  await search.fill("");
  await page.getByRole("button", { name: "Filters" }).click();
  await page.getByLabel("Type").selectOption({ label: "Transfers" });
  await expect(list.getByRole("button")).toHaveCount(1);
  await expect(page.getByTestId("shown-in")).toHaveText("Rs. 0.00");
  await expect(page.getByTestId("shown-out")).toHaveText("Rs. 0.00");
  await page.getByLabel("Type").selectOption({ label: "All types" });
  await page.getByLabel("Account").selectOption({ label: "Wallet" });
  await expect(list.getByRole("button")).toHaveCount(3);
  await page.getByRole("button", { name: "Clear filters" }).click();
  await expect(list.getByRole("button")).toHaveCount(5);

  // Details of the expense, then edit its amount
  await list.getByRole("button", { name: /Term books/ }).click();
  const details = page.getByRole("dialog", { name: "Transaction" });
  await expect(details.getByTestId("entry-amount")).toHaveText("−Rs. 1,250.50");
  await expect(details.getByText("School fees")).toBeVisible();
  await expect(details.getByText("Cash", { exact: true })).toBeVisible();
  await expect(details.getByTestId("entry-effect")).toContainText("Wallet");
  await expect(details.getByRole("button", { name: "Open receipt photo" }).locator("img")).toBeVisible();
  await details.getByRole("button", { name: "Edit" }).click();
  const edit = page.getByRole("dialog", { name: "Edit transaction" });
  await expect(edit.getByLabel("Amount")).toHaveValue("1250.50");
  await expect(edit.getByLabel("Notes (optional)")).toHaveValue("Paid at the school office");
  await edit.getByLabel("Amount").fill("1500");
  await save(page, "Edit transaction", "Save changes");
  await expect(page.getByTestId("shown-out")).toHaveText("Rs. 1,500.00");
  await expect(list.getByRole("button")).toHaveCount(5);

  // Duplicate the transfer (dated today), then delete the copy
  await list.getByRole("button", { name: /Meezan Current → Wallet/ }).click();
  await page.getByRole("dialog", { name: "Transaction" }).getByRole("button", { name: "Duplicate" }).click();
  const dup = page.getByRole("dialog", { name: "Duplicate transaction" });
  await expect(dup.getByLabel("Amount")).toHaveValue("10000.00");
  await save(page, "Duplicate transaction", "Save transfer");
  await expect(list.getByRole("button")).toHaveCount(6);
  await expect(await balanceOf(page, "Meezan Current")).toHaveText("Rs. 280,000.00");
  await expect(await balanceOf(page, "Wallet")).toHaveText("Rs. 23,500.00");

  await visible(page, "Activity").click();
  await list.getByRole("button", { name: /Meezan Current → Wallet/ }).first().click();
  const del = page.getByRole("dialog", { name: "Transaction" });
  await del.getByRole("button", { name: "Delete" }).click();
  await del.getByRole("button", { name: "Delete transaction" }).click();
  await expect(del).toBeHidden();
  await expect(list.getByRole("button")).toHaveCount(5);
  // 100,000 + 200,000 - 10,000 and 5,000 + 10,000 - 1,500
  await expect(await balanceOf(page, "Meezan Current")).toHaveText("Rs. 290,000.00");
  await expect(await balanceOf(page, "Wallet")).toHaveText("Rs. 13,500.00");

  // The dashboard agrees: the transfer is neither income nor spending
  await visible(page, "Home").click();
  await expect(page.getByTestId("period-income")).toHaveText("Rs. 200,000.00");
  await expect(page.getByTestId("period-expense")).toHaveText("Rs. 1,500.00");
  await expect(page.getByTestId("net-worth")).toHaveText("Rs. 303,500.00");

  // Archive the custom category: it leaves the form but stays on its transaction
  await visible(page, "Settings").click();
  await page.getByRole("link", { name: /Categories/ }).click();
  await page.getByTestId("category-list").getByRole("button", { name: /School fees/ }).click();
  await page.getByRole("dialog", { name: "Edit School fees" }).getByRole("button", { name: "Archive" }).click();
  await expect(page.getByRole("heading", { name: "Archived" })).toBeVisible();
  await expect(page.getByTestId("category-list")).not.toContainText("School fees");

  // Another device: everything, receipt included, comes from the server
  await synced(page);
  const other = await browser.newContext({ ...test.info().project.use });
  const second = await other.newPage();
  await second.goto("/sign-in/");
  await second.getByLabel("Username").fill(username);
  await second.getByLabel("PIN", { exact: true }).fill(PIN);
  await second.getByRole("button", { name: "Sign in" }).click();
  await expect(second).toHaveURL(/\/dashboard\/$/);
  await expect(second.getByTestId("net-worth")).toHaveText("Rs. 303,500.00");
  await visible(second, "Activity").click();
  const list2 = second.getByTestId("transaction-list");
  await expect(list2.getByRole("button")).toHaveCount(5);
  await list2.getByRole("button", { name: /Term books/ }).click();
  const details2 = second.getByRole("dialog", { name: "Transaction" });
  await expect(details2.getByTestId("entry-amount")).toHaveText("−Rs. 1,500.00");
  await expect(details2.getByRole("button", { name: "Open receipt photo" }).locator("img")).toBeVisible({ timeout: 15_000 });
  await expect(details2.getByText("(archived)")).toBeVisible();
  await other.close();
});
