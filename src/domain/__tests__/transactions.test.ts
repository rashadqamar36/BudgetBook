import { describe, expect, it } from "vitest";
import { buildPostings } from "@/domain/posting-rules";
import { categoryFamily, filterTransactions, readEntry, samePostings, searchTerms, shownTotals, transactionRows } from "@/domain/transactions";
import { accountClassOf, type Account, type AccountKind, type Category, type EntryType, type JournalEntry, type Posting } from "@/domain/types";

const base = { user_id: "u", version: 1, updated_at: "", deleted_at: null, change_seq: 1 };
const account = (id: string, kind: AccountKind, name = id): Account => ({
  ...base, created_at: "", id, kind, class: accountClassOf(kind), name, institution_name: kind === "bank" ? "Meezan Bank" : null, number_last4: null,
  currency: "PKR", color: null, icon: null, notes: null, opening_date: "2026-01-01", is_system: kind === "equity", archived_at: null, sort_order: 1,
});
const category = (id: string, kind: "income" | "expense", name = id, parent_id: string | null = null): Category => ({
  ...base, created_at: "", id, kind, name, parent_id, icon: null, color: null, is_system: false, system_key: null, archived_at: null, sort_order: 0,
});
const accounts = [account("bank", "bank", "Meezan Current"), account("cash", "cash", "Wallet"), account("card", "credit_card", "HBL Visa"), account("eq", "equity")];
const categories = [category("food", "expense", "Food"), category("dining", "expense", "Dining out", "food"), category("fuel", "expense", "Fuel"), category("salary", "income", "Salary")];

let n = 0;
const ledger: { entries: JournalEntry[]; postings: Posting[] } = { entries: [], postings: [] };
function add(type: EntryType, date: string, draft: Parameters<typeof buildPostings>[0], extra: Partial<JournalEntry> = {}) {
  const id = `e${++n}`;
  ledger.entries.push({
    ...base, id, created_at: `2026-01-01T00:00:${String(n).padStart(2, "0")}Z`, type, occurred_on: date, occurred_at: null, description: null, payee_or_source: null,
    reference: null, notes: null, payment_method: null, recurring_rule_id: null, recurrence_date: null, import_batch_id: null, import_hash: null, status: "posted", ...extra,
  });
  ledger.postings.push(...buildPostings(draft, "PKR").map((p) => ({ ...p, entry_id: id })));
  return id;
}
const salary = add("income", "2026-11-01", { type: "income", toAccountId: "bank", lines: [{ categoryId: "salary", amount: 20_000_000 }] }, { payee_or_source: "Acme Ltd" });
const lunch = add("expense", "2026-11-03", { type: "expense", fromAccountId: "cash", lines: [{ categoryId: "dining", amount: 125_050 }] }, { description: "Kolachi", payment_method: "cash" });
const pump = add("card_purchase", "2026-11-05", { type: "card_purchase", cardAccountId: "card", lines: [{ categoryId: "fuel", amount: 1_250_000 }] }, { description: "PSO" });
const pay = add("card_payment", "2026-11-20", { type: "card_payment", fromAccountId: "bank", cardAccountId: "card", amount: 1_250_000 }, { reference: "IBFT 7781" });
const atm = add("transfer", "2026-10-28", { type: "transfer", fromAccountId: "bank", toAccountId: "cash", amount: 1_500_000 });
const gone = add("expense", "2026-11-04", { type: "expense", fromAccountId: "cash", lines: [{ categoryId: "food", amount: 50_000 }] });
ledger.entries.find((e) => e.id === gone)!.deleted_at = "2026-11-05T00:00:00Z";

const byId = <T extends { id: string }>(xs: T[]) => new Map(xs.map((x) => [x.id, x]));
const rows = transactionRows(ledger.entries, ledger.postings, byId(accounts), byId(categories));
const ids = (f: Parameters<typeof filterTransactions>[1]) => filterTransactions(rows, f, categories).map((r) => r.entry.id);
const linesOf = (id: string) => ledger.postings.filter((p) => p.entry_id === id);
const entryOf = (id: string) => ledger.entries.find((e) => e.id === id)!;

describe("readEntry", () => {
  it("reads each form type back into its fields", () => {
    expect(readEntry(entryOf(salary), linesOf(salary))).toEqual({ type: "income", amount: 20_000_000, toAccountId: "bank", categoryId: "salary" });
    expect(readEntry(entryOf(lunch), linesOf(lunch))).toEqual({ type: "expense", amount: 125_050, fromAccountId: "cash", categoryId: "dining" });
    expect(readEntry(entryOf(pump), linesOf(pump))).toEqual({ type: "card_purchase", amount: 1_250_000, cardAccountId: "card", categoryId: "fuel" });
    expect(readEntry(entryOf(pay), linesOf(pay))).toEqual({ type: "card_payment", amount: 1_250_000, fromAccountId: "bank", cardAccountId: "card" });
    expect(readEntry(entryOf(atm), linesOf(atm))).toEqual({ type: "transfer", amount: 1_500_000, fromAccountId: "bank", toAccountId: "cash" });
  });

  it("round-trips: the fields build the same postings again", () => {
    const f = readEntry(entryOf(lunch), linesOf(lunch))!;
    const again = buildPostings({ type: "expense", fromAccountId: f.fromAccountId!, lines: [{ categoryId: f.categoryId!, amount: f.amount }] }, "PKR");
    expect(samePostings(again, linesOf(lunch))).toBe(true);
  });

  it("does not read split entries or corrections", () => {
    const split = buildPostings({ type: "expense", fromAccountId: "cash", lines: [{ categoryId: "food", amount: 100 }, { categoryId: "fuel", amount: 200 }] }, "PKR");
    expect(readEntry({ type: "expense" }, split.map((p) => ({ ...p, entry_id: "x" })))).toBeNull();
    const adj = buildPostings({ type: "adjustment", accountId: "cash", equityAccountId: "eq", amount: 100 }, "PKR");
    expect(readEntry({ type: "adjustment" }, adj.map((p) => ({ ...p, entry_id: "x" })))).toBeNull();
  });
});

describe("samePostings", () => {
  it("ignores ids and order but not amounts", () => {
    const a = linesOf(lunch);
    expect(samePostings([...a].reverse().map((p) => ({ ...p, id: "other" })), a)).toBe(true);
    expect(samePostings(a.map((p) => ({ ...p, amount: p.amount * 2 })), a)).toBe(false);
  });
});

describe("transaction history", () => {
  it("lists live entries newest first", () => {
    expect(rows.map((r) => r.entry.id)).toEqual([pay, pump, lunch, salary, atm]);
  });

  it("searches description, source, reference, category, parent category, account and bank", () => {
    expect(ids({ query: "kolachi" })).toEqual([lunch]);
    expect(ids({ query: "acme" })).toEqual([salary]);
    expect(ids({ query: "IBFT" })).toEqual([pay]);
    expect(ids({ query: "dining" })).toEqual([lunch]);
    expect(ids({ query: "food" })).toEqual([lunch]); // the parent of Dining out
    expect(ids({ query: "visa" })).toEqual([pay, pump]);
    expect(ids({ query: "meezan bank" })).toEqual([pay, salary, atm]);
    expect(ids({ query: "cash" })).toEqual([lunch]); // the payment method
    expect(ids({ query: "rent" })).toEqual([]); // not inside "Meezan Current"
    expect(ids({ query: "curr" })).toEqual([pay, salary, atm]);
  });

  it("matches amounts with or without separators and the currency", () => {
    expect(ids({ query: "1250.5" })).toEqual([lunch]);
    expect(ids({ query: "1,250.50" })).toEqual([lunch]);
    expect(ids({ query: "Rs.12,500" })).toEqual([pay, pump]);
    expect(ids({ query: "200000" })).toEqual([salary]);
    expect(ids({ query: "7781" })).toEqual([pay]); // a number in a reference
  });

  it("filters by date range, type, account and category with its subcategories", () => {
    expect(ids({ from: "2026-11-01", to: "2026-11-30" })).toEqual([pay, pump, lunch, salary]);
    expect(ids({ group: "spending" })).toEqual([pump, lunch]);
    expect(ids({ group: "transfer" })).toEqual([atm]);
    expect(ids({ accountId: "card" })).toEqual([pay, pump]);
    expect(ids({ categoryId: "food" })).toEqual([lunch]);
    expect(ids({ categoryId: "food", from: "2026-11-04" })).toEqual([]);
    expect(ids({ accountId: "bank", group: "income", query: "acme" })).toEqual([salary]);
  });

  it("totals count only income and spending, never transfers or card payments", () => {
    expect(shownTotals(rows, "PKR")).toEqual({ count: 5, moneyIn: 20_000_000, moneyOut: 1_375_050 });
    const cardOnly = filterTransactions(rows, { accountId: "card" });
    expect(shownTotals(cardOnly, "PKR")).toEqual({ count: 2, moneyIn: 0, moneyOut: 1_250_000 });
  });

  it("splits search terms", () => {
    expect(searchTerms("  Rs.1,250  lunch ")).toEqual({ words: ["lunch"], numbers: ["1250"] });
    expect(categoryFamily("food", categories)).toEqual(new Set(["food", "dining"]));
  });
});
