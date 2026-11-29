import { describe, expect, it } from "vitest";
import { buildPostings, type EntryDraft } from "../posting-rules";
import { buildReport, MAX_DAILY_DAYS, REPORT_IDS, trailingMonths, type Report, type ReportInput } from "../report-builder";
import { livePostings, type Ledger } from "../reports";
import { accountClassOf, type Account, type AccountKind, type Category, type CreditCardDetails, type JournalEntry, type Posting } from "../types";

const base = { user_id: "u", version: 1, created_at: "2026-01-01T00:00:00Z", updated_at: "2026-01-01T00:00:00Z", deleted_at: null, change_seq: 1 };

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
  category("salary", "income"), category("food", "expense"), category("grocery", "expense", "food"),
  category("rent", "expense"), category("fuel", "expense"), category("interest", "expense"),
];
const cards: CreditCardDetails[] = [{
  ...base, id: "card", card_name: null, network: null, credit_limit: 100_000_00, statement_day: 1, due_days_after_statement: 20, due_day: null, last4: null,
}];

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
  return { accounts, categories, entries, postings, cards };
}

// October rent, then a November with salary, bank and card spending, a card
// payment, transfers, a refund, a loan, and entries that must be ignored.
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
  ["2026-11-11", { type: "expense", fromAccountId: "bank", lines: [{ categoryId: "food", amount: 99_000_00 }] }, { deleted_at: "2026-11-12T00:00:00Z" }],
  ["2026-11-12", { type: "income", toAccountId: "bank", lines: [{ categoryId: "salary", amount: 99_000_00 }] }, { status: "void" }],
  ["2026-11-29", { type: "expense", fromAccountId: "cash", lines: [{ categoryId: "fuel", amount: 500_00 }] }],
]);
const live = livePostings(ledger);

function input(from: string, to: string, extra: Partial<ReportInput> = {}): ReportInput {
  return { ledger, live, categories, currency: "PKR", today: "2026-11-29", from, to, label: `${from} to ${to}`, kindLabel: (k) => k, ...extra };
}
const fig = (r: Report, label: string) => r.figures.find((f) => f.label === label)?.value;
const table = (r: Report, title: string) => {
  const t = r.tables.find((x) => x.title.startsWith(title));
  if (!t) throw new Error(`no table ${title}`);
  return t;
};

describe("every report", () => {
  it("builds from an empty ledger without errors", () => {
    const empty: Ledger = { accounts: [], categories: [], entries: [], postings: [] };
    for (const id of REPORT_IDS) {
      const r = buildReport(id, { ...input("2026-11-01", "2026-11-30"), ledger: empty, live: [], categories: [] });
      expect(r.id).toBe(id);
      for (const t of r.tables) for (const row of t.rows) for (const c of t.columns) expect(row[c.key] === undefined || row[c.key] === null || ["string", "number"].includes(typeof row[c.key])).toBe(true);
    }
  });

  it("keeps every money value a whole number of minor units", () => {
    for (const id of REPORT_IDS) {
      const r = buildReport(id, input("2026-11-01", "2026-11-30"));
      for (const f of r.figures) if (f.kind === "money" && typeof f.value === "number") expect(Number.isInteger(f.value)).toBe(true);
      for (const t of r.tables) for (const row of [...t.rows, t.totals ?? {}]) for (const c of t.columns) {
        const v = row[c.key];
        if (c.kind === "money" && typeof v === "number") expect(Number.isInteger(v), `${id} ${t.title} ${c.key}`).toBe(true);
      }
    }
  });
});

describe("daily report", () => {
  const r = buildReport("daily", input("2026-11-01", "2026-11-30"));
  const rows = table(r, "By day").rows;
  const day = (d: string) => rows.find((x) => x.date === d)!;

  it("has one row per day with income and spending from categories only", () => {
    expect(rows).toHaveLength(30);
    expect(day("2026-11-01")).toMatchObject({ income: 200_000_00, spending: 0, count: 1 });
    expect(day("2026-11-03")).toMatchObject({ spending: 15_000_00, count: 1 });
    expect(day("2026-11-09")).toMatchObject({ spending: -1_000_00 }); // refund
    // card payment, transfers and loans are not income or spending
    for (const d of ["2026-11-05", "2026-11-06", "2026-11-07", "2026-11-10", "2026-11-21"]) expect(day(d)).toMatchObject({ income: 0, spending: 0, count: 0 });
    expect(day("2026-11-20")).toMatchObject({ spending: 1_500_00 }); // only the interest
  });

  it("totals the period and ignores deleted and void entries", () => {
    expect(fig(r, "Income")).toBe(200_000_00);
    expect(fig(r, "Spending")).toBe(80_000_00);
    expect(fig(r, "Net")).toBe(120_000_00);
    expect(fig(r, "Average spending per day")).toBe(Math.round(80_000_00 / 30));
    expect(table(r, "By day").totals).toMatchObject({ income: 200_000_00, spending: 80_000_00 });
    expect(r.chart?.series[1].values.reduce((s, v) => s + v, 0)).toBe(80_000_00);
  });

  it("caps long ranges and handles an inverted range", () => {
    const year = buildReport("daily", input("2025-01-01", "2026-11-30"));
    expect(year.tables[0].rows).toHaveLength(MAX_DAILY_DAYS);
    expect(year.chart).toBeNull();
    expect(year.notes[0]).toContain(`first ${MAX_DAILY_DAYS} days`);
    expect(buildReport("daily", input("2026-11-05", "2026-11-01")).tables[0].rows).toHaveLength(1);
  });
});

describe("categories report", () => {
  const r = buildReport("categories", input("2026-11-01", "2026-11-30"));

  it("lists main categories by size with subcategories under them", () => {
    const rows = table(r, "Spending").rows;
    expect(rows.map((x) => x.category)).toEqual(["rent", "food", "grocery", "fuel", "interest"]);
    expect(rows[1]).toMatchObject({ amount: 2_000_00, parent: null }); // 3,000 - 1,000 refund
    expect(rows[2]).toMatchObject({ amount: 12_000_00, parent: "food" });
    expect(table(r, "Spending").totals).toMatchObject({ amount: 80_000_00, share: 1 });
    const shares = rows.reduce((s, x) => s + (x.share as number), 0);
    expect(shares).toBeCloseTo(1, 10);
  });

  it("charts main categories with their subcategories added in", () => {
    expect(r.chart?.labels).toEqual(["rent", "food", "fuel", "interest"]);
    expect(r.chart?.series[0].values).toEqual([60_000_00, 14_000_00, 4_500_00, 1_500_00]);
    expect(fig(r, "Largest")).toBe("rent");
    expect(table(r, "Income").rows).toEqual([expect.objectContaining({ category: "salary", amount: 200_000_00, share: 1, count: 1 })]);
  });
});

describe("monthly report", () => {
  const r = buildReport("monthly", input("2026-11-01", "2026-11-30"));

  it("summarises the month and compares it with the month before", () => {
    expect(r.period).toBe("November 2026");
    expect(fig(r, "Income")).toBe(200_000_00);
    expect(fig(r, "Spending")).toBe(80_000_00);
    expect(fig(r, "Saved")).toBe(120_000_00);
    expect(fig(r, "Savings rate")).toBeCloseTo(0.6);
    const cmp = table(r, "Compared with October 2026").rows;
    expect(cmp[1]).toMatchObject({ item: "Spending", now: 80_000_00, before: 30_000_00 });
    expect(cmp[1].change).toBeCloseTo(50 / 30);
    expect(cmp[0].change).toBeNull(); // no income in October
  });

  it("shows net worth at today's date for the current month", () => {
    // 31 Oct: 50,000 - 30,000; today: + 200,000 income - 80,000 spending
    expect(fig(r, "Net worth at month end")).toBe(140_000_00);
    expect(fig(r, "Change in net worth")).toBe(120_000_00);
    const balances = table(r, "Balances on 29 November 2026").rows;
    expect(balances.find((b) => b.account === "card")?.balance).toBe(4_000_00); // owed, shown positive
    expect(balances.some((b) => b.account === "usd" || b.account === "eq")).toBe(false);
  });
});

describe("annual report", () => {
  const r = buildReport("annual", input("2026-01-01", "2026-12-31"));

  it("adds up the year month by month", () => {
    expect(table(r, "By month").rows).toHaveLength(12);
    expect(fig(r, "Income")).toBe(200_000_00);
    expect(fig(r, "Spending")).toBe(110_000_00);
    expect(fig(r, "Average monthly spending")).toBe(55_000_00); // two months with activity
    expect(fig(r, "Change in net worth")).toBe(140_000_00);
    expect(r.chart?.series[0].values[10]).toBe(200_000_00);
    expect(r.notes[0]).toBe("Best month for saving: November 2026.");
    expect(table(r, "Compared with 2025").rows[1]).toMatchObject({ now: 110_000_00, before: 0 });
  });
});

describe("account balances report", () => {
  const r = buildReport("accounts", input("2026-11-01", "2026-11-25"));

  it("lists what you have and what you owe as of the end of the period", () => {
    expect(r.period).toBe("As of 25 November 2026");
    const have = table(r, "What you have");
    expect(Object.fromEntries(have.rows.map((x) => [x.account, x.balance]))).toEqual({ bank: 186_500_00, savings: 40_000_00, cash: 1_000_00, lent: 7_000_00 });
    expect(have.totals?.balance).toBe(234_500_00);
    const owe = table(r, "What you owe");
    expect(Object.fromEntries(owe.rows.map((x) => [x.account, x.balance]))).toEqual({ card: 4_000_00, loan: 90_000_00 });
    expect(fig(r, "Net worth")).toBe(140_500_00);
    expect(r.notes).toEqual(["1 account is in another currency and not included."]);
  });

  it("never looks past today", () => {
    expect(buildReport("accounts", input("2026-12-01", "2026-12-31")).period).toBe("As of 29 November 2026");
  });
});

describe("credit card utilization report", () => {
  const r = buildReport("cards", input("2026-11-01", "2026-11-25"));

  it("shows owed, available and utilization against the limit", () => {
    expect(table(r, "Cards").rows).toEqual([{ card: "card", limit: 100_000_00, owed: 4_000_00, available: 96_000_00, utilization: 0.04 }]);
    expect(fig(r, "Utilization")).toBeCloseTo(0.04);
    expect(fig(r, "Available")).toBe(96_000_00);
  });

  it("tracks month-end balances, counting each purchase once", () => {
    const history = table(r, "Month-end utilization").rows;
    expect(history).toHaveLength(12);
    expect(history.at(-1)).toMatchObject({ month: "November 2026", owed: 4_000_00 });
    expect(history.at(-2)).toMatchObject({ month: "October 2026", owed: 0, utilization: 0 });
  });

  it("leaves cards without a limit out of utilization", () => {
    const noLimit = buildReport("cards", { ...input("2026-11-01", "2026-11-25"), ledger: { ...ledger, cards: [] } });
    expect(fig(noLimit, "Owed on cards")).toBe(4_000_00);
    expect(fig(noLimit, "Utilization")).toBeNull();
    expect(noLimit.chart).toBeNull();
  });
});

describe("savings trend report", () => {
  it("covers the trailing 12 months with a running total", () => {
    const r = buildReport("savings", input("2026-11-01", "2026-11-30"));
    expect(r.period).toBe("December 2025 to November 2026");
    const rows = table(r, "By month").rows;
    expect(rows.at(-2)).toMatchObject({ saved: -30_000_00, cumulative: -30_000_00 });
    expect(rows.at(-1)).toMatchObject({ saved: 120_000_00, cumulative: 90_000_00 });
    expect(fig(r, "Saved in 12 months")).toBe(90_000_00);
    expect(fig(r, "Months saving")).toBe("1 of 12");
  });

  it("builds trailing months across year ends", () => {
    expect(trailingMonths("2026-03-31", 4)).toEqual(["2025-12", "2026-01", "2026-02", "2026-03"]);
    expect(trailingMonths("2026-11-29")).toHaveLength(12);
  });
});

describe("net worth history report", () => {
  it("takes net worth on the last day of each month, and today for this month", () => {
    const r = buildReport("networth", input("2026-11-01", "2026-11-30"));
    const rows = table(r, "Month end").rows;
    expect(rows[0]).toMatchObject({ date: "2025-12-31", net: 0, change: null });
    expect(rows[1]).toMatchObject({ date: "2026-01-31", net: 50_000_00, change: 50_000_00 });
    expect(rows.at(-2)).toMatchObject({ date: "2026-10-31", net: 20_000_00 });
    expect(rows.at(-1)).toMatchObject({ date: "2026-11-29", net: 140_000_00, liabilities: 94_000_00 });
    expect(fig(r, "Change in 12 months")).toBe(140_000_00);
  });
});
