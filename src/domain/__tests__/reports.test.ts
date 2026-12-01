import { describe, expect, it } from "vitest";
import { buildPostings, type EntryDraft } from "../posting-rules";
import {
  accountBalances,
  balanceSheet,
  budgetUtilization,
  categoryBreakdown,
  chartMonths,
  cumulativeSpending,
  lastStatementDate,
  livePostings,
  monthlyTotals,
  occurrencesBetween,
  periodTotals,
  recentEntries,
  statementDueDate,
  summarizeEntry,
  upcomingBills,
  type Ledger,
} from "../reports";
import { accountClassOf, type Account, type AccountKind, type Budget, type Category, type CreditCardDetails, type JournalEntry, type Posting, type RecurringRule } from "../types";
import { previousPeriod, resolvePeriod, todayIn } from "../periods";

const base = { user_id: "u", version: 1, created_at: "2026-11-01T00:00:00Z", updated_at: "2026-11-01T00:00:00Z", deleted_at: null, change_seq: 1 };

function account(id: string, kind: AccountKind, extra: Partial<Account> = {}): Account {
  return {
    ...base, id, kind, class: accountClassOf(kind), name: id, institution_name: null, number_last4: null, currency: "PKR",
    color: null, icon: null, notes: null, opening_date: "2026-01-01", is_system: kind === "equity", archived_at: null, sort_order: 0, ...extra,
  };
}
function category(id: string, kind: "income" | "expense", parent: string | null = null): Category {
  return { ...base, id, kind, name: id, parent_id: parent, icon: null, color: null, is_system: false, system_key: null, archived_at: null, sort_order: 0 };
}

const accounts = [
  account("bank", "bank"), account("savings", "savings"), account("cash", "cash"), account("card", "credit_card"),
  account("loan", "loan_payable"), account("lent", "loan_receivable"), account("eq", "equity"),
  account("usd", "bank", { currency: "USD" }),
];
const categories = [
  category("salary", "income"), category("interest_in", "income"),
  category("food", "expense"), category("grocery", "expense", "food"), category("rent", "expense"),
  category("fuel", "expense"), category("interest", "expense"),
];

let n = 0;
function makeLedger(rows: [string, EntryDraft, Partial<JournalEntry>?][]): Ledger {
  const entries: JournalEntry[] = [];
  const postings: Posting[] = [];
  for (const [date, draft, extra] of rows) {
    const id = `e${++n}`;
    entries.push({
      ...base, id, type: draft.type, occurred_on: date, occurred_at: null, description: null, payee_or_source: null, reference: null,
      notes: null, payment_method: null, recurring_rule_id: null, recurrence_date: null, import_batch_id: null, import_hash: null,
      status: "posted", created_at: `${date}T10:00:00Z`, ...extra,
    });
    for (const p of buildPostings(draft, "PKR")) postings.push({ ...p, entry_id: id });
  }
  return { accounts, categories, entries, postings };
}

// A realistic November: salary, spending on bank and card, a card payment,
// a transfer to savings, a refund, a loan, and some noise that must be ignored.
const ledger = makeLedger([
  ["2026-01-01", { type: "opening_balance", accountId: "bank", equityAccountId: "eq", amount: 50_000_00 }],
  ["2026-10-20", { type: "expense", fromAccountId: "bank", lines: [{ categoryId: "rent", amount: 30_000_00 }] }],
  ["2026-11-01", { type: "income", toAccountId: "bank", lines: [{ categoryId: "salary", amount: 200_000_00 }] }],
  ["2026-11-02", { type: "expense", fromAccountId: "bank", lines: [{ categoryId: "rent", amount: 60_000_00 }] }],
  ["2026-11-03", { type: "card_purchase", cardAccountId: "card", lines: [{ categoryId: "grocery", amount: 12_000_00 }, { categoryId: "food", amount: 3_000_00 }] }],
  ["2026-11-05", { type: "card_payment", fromAccountId: "bank", cardAccountId: "card", amount: 10_000_00 }],
  ["2026-11-06", { type: "transfer", fromAccountId: "bank", toAccountId: "savings", amount: 40_000_00 }],
  ["2026-11-07", { type: "transfer", fromAccountId: "bank", toAccountId: "cash", amount: 5_000_00 }],
  ["2026-11-08", { type: "expense", fromAccountId: "cash", lines: [{ categoryId: "fuel", amount: 4_000_00 }] }],
  ["2026-11-09", { type: "card_refund", cardAccountId: "card", lines: [{ categoryId: "food", amount: 1_000_00 }] }],
  ["2026-11-10", { type: "loan_borrow", toAccountId: "bank", loanAccountId: "loan", amount: 100_000_00 }],
  ["2026-11-20", { type: "loan_repay", fromAccountId: "bank", loanAccountId: "loan", principal: 10_000_00, interest: 1_500_00, interestCategoryId: "interest" }],
  ["2026-11-21", { type: "loan_give", fromAccountId: "bank", loanAccountId: "lent", amount: 7_000_00 }],
  // ignored: deleted, void, and a future-dated entry for balances as of the 25th
  ["2026-11-11", { type: "expense", fromAccountId: "bank", lines: [{ categoryId: "food", amount: 99_000_00 }] }, { deleted_at: "2026-11-12T00:00:00Z" }],
  ["2026-11-12", { type: "income", toAccountId: "bank", lines: [{ categoryId: "salary", amount: 99_000_00 }] }, { status: "void" }],
  ["2026-11-29", { type: "expense", fromAccountId: "cash", lines: [{ categoryId: "fuel", amount: 500_00 }] }],
]);
const live = livePostings(ledger);
const NOV = { from: "2026-11-01", to: "2026-11-30" };

describe("balances", () => {
  const balances = accountBalances(live, "2026-11-25");
  const sheet = balanceSheet(accounts, balances, "PKR");

  it("are the sum of postings, ignoring deleted, void and later entries", () => {
    // 50,000 - 30,000 + 200,000 - 60,000 - 10,000 - 40,000 - 5,000 + 100,000 - 11,500 - 7,000
    expect(balances.get("bank")).toBe(186_500_00);
    expect(balances.get("cash")).toBe(1_000_00);
    expect(balances.get("savings")).toBe(40_000_00);
    expect(balances.get("card")).toBe(-4_000_00); // 15,000 spent - 10,000 paid - 1,000 refund
    expect(balances.get("loan")).toBe(-90_000_00);
    expect(balances.get("lent")).toBe(7_000_00);
  });

  it("build assets, liabilities and net worth", () => {
    expect(sheet.bank).toBe(226_500_00);
    expect(sheet.cash).toBe(1_000_00);
    expect(sheet.cardOutstanding).toBe(4_000_00);
    expect(sheet.totalAssets).toBe(226_500_00 + 1_000_00 + 7_000_00);
    expect(sheet.totalLiabilities).toBe(94_000_00);
    expect(sheet.netWorth).toBe(sheet.totalAssets - sheet.totalLiabilities);
    expect(sheet.otherCurrencyAccounts).toBe(1);
  });

  it("net worth moves only with income and spending", () => {
    // opening 50,000 + income 200,000 - spending (30,000 + 60,000 + 15,000 + 4,000 - 1,000 + 1,500)
    expect(sheet.netWorth).toBe(50_000_00 + 200_000_00 - 109_500_00);
  });
});

describe("income and spending", () => {
  const t = periodTotals(live, categories, NOV.from, NOV.to, "PKR");

  it("counts only category lines", () => {
    expect(t.income).toBe(200_000_00);
    // rent 60,000 + card 15,000 + fuel 4,000 + fuel 500 - refund 1,000 + interest 1,500
    expect(t.expense).toBe(80_000_00);
    expect(t.savings).toBe(120_000_00);
    expect(t.savingsRate).toBeCloseTo(0.6);
  });

  it("never counts transfers, card payments, loans or opening balances", () => {
    const noise = makeLedger([
      ["2026-11-01", { type: "transfer", fromAccountId: "bank", toAccountId: "savings", amount: 1_000_00 }],
      ["2026-11-01", { type: "card_payment", fromAccountId: "bank", cardAccountId: "card", amount: 1_000_00 }],
      ["2026-11-01", { type: "loan_borrow", toAccountId: "bank", loanAccountId: "loan", amount: 1_000_00 }],
      ["2026-11-01", { type: "loan_give", fromAccountId: "bank", loanAccountId: "lent", amount: 1_000_00 }],
      ["2026-11-01", { type: "loan_collect", toAccountId: "bank", loanAccountId: "lent", principal: 1_000_00 }],
      ["2026-11-01", { type: "opening_balance", accountId: "cash", equityAccountId: "eq", amount: 1_000_00 }],
    ]);
    const z = periodTotals(livePostings(noise), categories, NOV.from, NOV.to, "PKR");
    expect([z.income, z.expense]).toEqual([0, 0]);
  });

  it("has no savings rate without income", () => {
    expect(periodTotals(live, categories, "2026-10-01", "2026-10-31", "PKR").savingsRate).toBeNull();
  });

  it("splits by month", () => {
    const months = monthlyTotals(live, categories, ["2026-10", "2026-11"], "PKR");
    expect(months).toEqual([
      { month: "2026-10", income: 0, expense: 30_000_00 },
      { month: "2026-11", income: 200_000_00, expense: 80_000_00 },
    ]);
  });

  it("chooses chart months", () => {
    expect(chartMonths("2026-11-01", "2026-11-30")).toEqual(["2026-06", "2026-07", "2026-08", "2026-09", "2026-10", "2026-11"]);
    expect(chartMonths("2026-01-01", "2026-12-31")).toHaveLength(12);
  });

  it("accumulates spending day by day", () => {
    const series = cumulativeSpending(live, categories, NOV.from, NOV.to, "PKR");
    expect(series).toHaveLength(30);
    expect(series[0]).toBe(0);
    expect(series[1]).toBe(60_000_00);
    expect(series[29]).toBe(80_000_00);
  });

  it("breaks spending down by top-level category", () => {
    const { slices, total } = categoryBreakdown(live, categories, NOV.from, NOV.to, "PKR");
    expect(total).toBe(80_000_00);
    expect(slices.map((s) => [s.categoryId, s.amount])).toEqual([
      ["rent", 60_000_00],
      ["food", 14_000_00], // grocery rolls up into food; refund reduces it
      ["fuel", 4_500_00],
      ["interest", 1_500_00],
    ]);
    expect(slices.reduce((s, x) => s + x.share, 0)).toBeCloseTo(1);
  });

  it("folds the tail into Other", () => {
    const { slices } = categoryBreakdown(live, categories, NOV.from, NOV.to, "PKR", 3);
    expect(slices.map((s) => s.name)).toEqual(["rent", "food", "Other (2)"]);
    expect(slices[2].amount).toBe(6_000_00);
  });
});

describe("budgets", () => {
  const budget = (category_id: string, amount: number, month = "2026-11-01"): Budget => ({ ...base, id: `b-${category_id}-${month}`, category_id, month, amount, alert_at_pct: 80 });

  it("compares spending with the budget, parents covering subcategories", () => {
    const u = budgetUtilization(live, categories, [budget("food", 20_000_00), budget("fuel", 4_000_00), budget("rent", 60_000_00, "2026-10-01")], NOV.from, NOV.to, "PKR");
    expect(u.budgeted).toBe(24_000_00);
    expect(u.spent).toBe(14_000_00 + 4_500_00);
    expect(u.overBudget).toBe(1); // fuel
    expect(u.ratio).toBeCloseTo(18_500 / 24_000);
  });

  it("does not count a subcategory budget twice inside its parent", () => {
    const u = budgetUtilization(live, categories, [budget("food", 20_000_00), budget("grocery", 15_000_00)], NOV.from, NOV.to, "PKR");
    expect(u.budgeted).toBe(20_000_00);
    expect(u.spent).toBe(14_000_00);
    expect(u.nearLimit).toBe(1); // grocery at 80%
  });

  it("is empty without budgets", () => {
    expect(budgetUtilization(live, categories, [], NOV.from, NOV.to, "PKR").ratio).toBeNull();
  });
});

describe("transaction summaries", () => {
  const acc = new Map(accounts.map((a) => [a.id, a]));
  const cat = new Map(categories.map((c) => [c.id, c]));
  const of = (id: string) => summarizeEntry(ledger.entries.find((e) => e.id === id)!, ledger.postings.filter((p) => p.entry_id === id), acc, cat);

  it("describes each kind with the right direction and amount", () => {
    const [cardPurchase, cardPayment, transfer, refund] = ["e5", "e6", "e7", "e10"].map(of);
    expect([cardPurchase.direction, cardPurchase.amount, cardPurchase.detail]).toEqual(["out", 15_000_00, "grocery, food · card"]);
    expect([cardPayment.direction, cardPayment.amount, cardPayment.detail]).toEqual(["move", 10_000_00, "bank → card"]);
    expect([transfer.direction, transfer.amount]).toEqual(["move", 40_000_00]);
    expect([refund.direction, refund.amount]).toEqual(["in", 1_000_00]);
  });

  it("lists the latest live entries first", () => {
    const recent = recentEntries(ledger.entries, 3);
    expect(recent.map((e) => e.occurred_on)).toEqual(["2026-11-29", "2026-11-21", "2026-11-20"]);
  });
});

describe("upcoming bills", () => {
  const card: CreditCardDetails = { ...base, id: "card", card_name: null, network: "visa", credit_limit: 500_000_00, statement_day: 4, due_days_after_statement: null, due_day: 25, last4: "1234" };

  it("works out statement and due dates, including short months", () => {
    expect(lastStatementDate(4, "2026-11-25")).toBe("2026-11-04");
    expect(lastStatementDate(31, "2026-11-25")).toBe("2026-10-31");
    expect(lastStatementDate(31, "2026-11-30")).toBe("2026-11-30");
    expect(statementDueDate(card, "2026-11-04")).toBe("2026-11-25");
    expect(statementDueDate({ due_day: 2, due_days_after_statement: null }, "2026-11-04")).toBe("2026-12-02");
    expect(statementDueDate({ due_day: null, due_days_after_statement: 20 }, "2026-11-30")).toBe("2026-12-20");
  });

  it("shows what is still owed on the card statement", () => {
    // owed at 4 Nov close: 15,000 spent; paid 10,000 on the 5th; refund 1,000 on the 9th
    const bills = upcomingBills({ ...ledger, cards: [card] }, live, "2026-11-20");
    expect(bills).toHaveLength(1);
    expect(bills[0]).toMatchObject({ kind: "card", dueOn: "2026-11-25", amount: 4_000_00, overdue: false });
  });

  it("drops a paid statement", () => {
    const paid = makeLedger([["2026-11-15", { type: "card_payment", fromAccountId: "bank", cardAccountId: "card", amount: 4_000_00 }]]);
    const all = livePostings({ entries: [...ledger.entries, ...paid.entries], postings: [...ledger.postings, ...paid.postings] });
    expect(upcomingBills({ ...ledger, cards: [card] }, all, "2026-11-20")).toEqual([]);
  });

  const rule = (extra: Partial<RecurringRule>): RecurringRule => ({
    ...base, id: "r1", description: "Internet", freq: "monthly", interval_count: 1, by_month_day: 31, start_date: "2026-01-31",
    end_date: null, mode: "remind", next_due_on: null, paused_at: null,
    template: { type: "expense", postings: [{ id: "x", account_id: "bank", amount: -3_000_00, currency: "PKR" }, { id: "y", category_id: "rent", amount: 3_000_00, currency: "PKR" }] },
    ...extra,
  });

  it("repeats on the right days", () => {
    expect(occurrencesBetween(rule({}), "2026-01-01", "2026-04-30")).toEqual(["2026-01-31", "2026-02-28", "2026-03-31", "2026-04-30"]);
    expect(occurrencesBetween(rule({ freq: "weekly", interval_count: 2, start_date: "2026-11-02" }), "2026-11-01", "2026-11-30")).toEqual(["2026-11-02", "2026-11-16", "2026-11-30"]);
    expect(occurrencesBetween(rule({ end_date: "2026-02-15" }), "2026-01-01", "2026-12-31")).toEqual(["2026-01-31"]);
  });

  it("lists recurring payments not yet entered, late ones first", () => {
    const bills = upcomingBills({ ...ledger, rules: [rule({})] }, live, "2026-11-10");
    expect(bills.map((b) => [b.dueOn, b.overdue, b.amount])).toEqual([
      ["2026-10-31", true, 3_000_00],
      ["2026-11-30", false, 3_000_00],
    ]);
    const entered = makeLedger([["2026-10-31", { type: "expense", fromAccountId: "bank", lines: [{ categoryId: "rent", amount: 3_000_00 }] }, { recurring_rule_id: "r1", recurrence_date: "2026-10-31" }]]);
    const withEntry = { ...ledger, entries: [...ledger.entries, ...entered.entries], rules: [rule({})] };
    expect(upcomingBills(withEntry, live, "2026-11-10").map((b) => b.dueOn)).toEqual(["2026-11-30"]);
    expect(upcomingBills({ ...ledger, rules: [rule({ paused_at: "2026-11-01T00:00:00Z" })] }, live, "2026-11-10")).toEqual([]);
  });
});

describe("periods", () => {
  it("resolves months, years and custom ranges", () => {
    expect(resolvePeriod({ kind: "month", year: 2026, month: 2 })).toMatchObject({ from: "2026-02-01", to: "2026-02-28", days: 28, label: "February 2026" });
    expect(resolvePeriod({ kind: "year", year: 2026 })).toMatchObject({ from: "2026-01-01", to: "2026-12-31", days: 365 });
    expect(resolvePeriod({ kind: "custom", from: "2026-11-20", to: "2026-11-01" })).toMatchObject({ from: "2026-11-01", to: "2026-11-20", days: 20 });
    expect(() => resolvePeriod({ kind: "custom", from: "2026-02-30", to: "2026-03-01" })).toThrow();
  });

  it("finds the previous period", () => {
    expect(previousPeriod({ kind: "month", year: 2026, month: 1 })).toEqual({ kind: "month", year: 2025, month: 12 });
    expect(previousPeriod({ kind: "custom", from: "2026-11-11", to: "2026-11-20" })).toEqual({ kind: "custom", from: "2026-11-01", to: "2026-11-10" });
  });

  it("uses the person's time zone for today", () => {
    const lateUtc = new Date("2026-11-28T20:30:00Z"); // 01:30 on the 29th in Karachi
    expect(todayIn("Asia/Karachi", lateUtc)).toBe("2026-11-29");
    expect(todayIn("America/New_York", lateUtc)).toBe("2026-11-28");
  });
});

describe("accounts created on this device", () => {
  it("count before the server has filled in their class", () => {
    const fresh = accounts.map((a) => ({ ...a, class: undefined as unknown as Account["class"] }));
    const sheet = balanceSheet(fresh, accountBalances(live, "2026-11-25"), "PKR");
    expect(sheet.cardOutstanding).toBe(4_000_00);
    expect(sheet.totalLiabilities).toBe(94_000_00);
    expect(sheet.bank).toBe(226_500_00);
  });
});
