import { chromium, devices } from "playwright";
const out = "/tmp/claude-0/shots3";
const browser = await chromium.launch();
async function setup(ctx, tag) {
  const page = await ctx.newPage();
  await page.goto("http://127.0.0.1:3000/sign-up/");
  await page.getByLabel("Email").fill(`shot3-${Date.now()}-${tag}@example.com`);
  await page.getByLabel("Password", { exact: true }).fill("Sup3rSecretPass");
  await page.getByLabel("Confirm password").fill("Sup3rSecretPass");
  await page.getByRole("button", { name: "Create account" }).click();
  await page.getByRole("link", { name: "Sync status" }).filter({ visible: true }).first().filter({ hasText: "Synced" }).waitFor({ timeout: 20000 });
  await page.waitForTimeout(500);
  await page.screenshot({ path: `${out}/${tag}-empty.png` });
  const acc = async (type, name, balance, extra = {}) => {
    const s = page.getByRole("dialog", { name: "Add account" });
    await s.getByLabel("Type").selectOption({ label: type });
    await s.getByLabel("Name").fill(name);
    if (balance) await s.getByLabel("Amount").fill(balance);
    for (const [k, v] of Object.entries(extra)) await s.getByLabel(k).fill(v);
    await s.getByRole("button", { name: "Add account" }).click();
    await page.getByRole("dialog", { name: "Quick add" }).waitFor();
  };
  const add = async (type, amount, fields = {}, date, desc) => {
    const s = page.getByRole("dialog", { name: "Quick add" });
    await s.getByRole("tab", { name: type, exact: true }).click();
    await s.getByLabel("Amount").fill(amount);
    for (const [k, v] of Object.entries(fields)) await s.getByLabel(k, { exact: true }).selectOption({ label: v });
    if (date) await s.getByLabel("Date").fill(date);
    if (desc) await s.getByLabel("Description").fill(desc);
    await s.getByRole("button", { name: "Save and add another" }).click();
    await page.waitForTimeout(150);
  };
  await page.getByRole("button", { name: "Add account" }).click();
  await acc("Bank account", "Meezan Current", "180,000", { "As of": "2026-06-01" });
  for (const [m, sal] of [["06", "190000"], ["07", "190000"], ["08", "195000"], ["09", "195000"], ["10", "205000"], ["11", "205000"]]) {
    await add("Income", sal, { Category: "Salary" }, `2026-${m}-01`, "Salary");
    await add("Expense", String(60000 + Number(m) * 1000), { Category: "House Maintenance" }, `2026-${m}-03`, "Rent");
    await add("Expense", String(18000 + Number(m) * 900), { Category: "Grocery" }, `2026-${m}-09`, "Imtiaz");
    await add("Expense", "7800", { Category: "Electricity" }, `2026-${m}-15`, "K-Electric");
  }
  await add("Expense", "12500", { Category: "Fuel" }, "2026-11-12", "PSO");
  await add("Expense", "4200", { Category: "Internet" }, "2026-11-20", "Nayatel");
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Add", exact: true }).click();
  await acc("Credit card", "HBL Visa", "", { "Statement day": "20", "Payment due day": "8", "Credit limit (optional)": "300000" });
  await add("Card purchase", "23000", { Category: "Shopping" }, "2026-11-14", "Daraz");
  await add("Card purchase", "8600", { Category: "Food" }, "2026-11-18", "Kolachi");
  await add("Card payment", "10000", { "Paid from": "Meezan Current" }, "2026-11-25");
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Add", exact: true }).click();
  await acc("Cash", "Wallet", "6,000", { "As of": "2026-11-01" });
  await add("Transfer", "15000", { From: "Meezan Current", To: "Wallet" }, "2026-11-22", "ATM");
  await add("Expense", "3500", { "Paid from": "Wallet", Category: "Transport" }, "2026-11-27", "Careem");
  await page.getByRole("button", { name: "Save and add another" }).waitFor();
  await page.getByRole("tab", { name: "Expense", exact: true }).click();
  await page.waitForTimeout(400);
  await page.screenshot({ path: `${out}/${tag}-quickadd.png` });
  await page.keyboard.press("Escape");
  await page.waitForTimeout(1500);
  return page;
}
for (const scheme of ["light", "dark"]) {
  const ctx = await browser.newContext({ ...devices["iPhone 15"], colorScheme: scheme });
  const page = await setup(ctx, `phone-${scheme}`);
  await page.screenshot({ path: `${out}/phone-${scheme}-dash.png`, fullPage: true });
  await ctx.close();
}
const d = await browser.newContext({ viewport: { width: 1366, height: 900 }, deviceScaleFactor: 1 });
const p = await setup(d, "desktop");
await p.screenshot({ path: `${out}/desktop-dash.png`, fullPage: true });
await browser.close();
