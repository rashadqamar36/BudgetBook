/**
 * Financial calculation tests: thousands of random ledgers, each checked against
 * accounting rules that must always hold, whatever the person records. A seeded
 * generator makes every run the same, and a failure names its seed.
 */
import { describe, expect, it } from "vitest";
import { buildPostings, type EntryDraft } from "../posting-rules";
import { buildReport, type ReportInput } from "../report-builder";
import { accountBalances, balanceSheet, livePostings, monthlyTotals, periodTotals, type Ledger } from "../reports";
import { accountClassOf, type Account, type AccountKind, type Category, type CreditCardDetails, type JournalEntry, type Posting } from "../types";

const base = { user_id: "u", version: 1, created_at: "2026-01-01T00:00:00Z", updated_at: "2026-01-01T00:00:00Z", deleted_at: null, change_seq: 1 };

function account(id: string, kind: AccountKind): Account {
  return {
    ...base, id, kind, class: accountClassOf(kind), name: id, institution_name: null, number_last4: null, currency: "PKR",
    color: null, icon: null, notes: null, opening_date: "2025-01-01", is_system: kind === "equity", archived_at: null, sort_order: 0,
  };
}
function category(id: string, kind: "income" | "expense", parent: string | null = null): Category {
  return { ...base, id, kind, name: id, parent_id: parent, icon: null, color: null, is_system: false, system_key: null, archived_at: null, sort_order: 0 };
}

const ACCOUNTS = [
  account("bank", "bank"), account("bank2", "bank"), account("cash", "cash"), account("savings", "savings"),
  account("card", "credit_card"), account("card2", "credit_card"), account("loan", "loan_payable"), account("lent", "loan_receivable"),
  account("eq", "equity"),
];
const CATEGORIES = [
  category("salary", "income"), category("bonus", "income"), category("interest_in", "income"),
  category("food", "expense"), category("grocery", "expense", "food"), category("rent", "expense"),
  category("fuel", "expense"), category("interest", "expense"),
];
const CARDS: CreditCardDetails[] = [
  { ...base, id: "card", card_name: null, network: null, credit_limit: 300_000_00, statement_day: 20, due_days_after_statement: 15, due_day: null, last4: null },
];
const INCOME = ["salary", "bonus", "interest_in"];
const EXPENSE = ["food", "grocery", "rent", "fuel", "interest"];
const OWN = ["bank", "bank2", "cash", "savings"];
const CARD = ["card", "card2"];

/** mulberry32: small, fast, seeded */
function rng(seed: number) {
  let a = seed >>> 0;
  const next = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const int = (lo: number, hi: number) => lo + Math.floor(next() * (hi - lo + 1));
  const pick = <T,>(xs: readonly T[]) => xs[int(0, xs.length - 1)];
  return { next, int, pick };
}

function randomDraft(r: ReturnType<typeof rng>): EntryDraft {
  const amount = () => r.int(1, 50_000_00); // up to Rs. 50,000.00, any paisa
  const lines = (cats: string[]) => Array.from({ length: r.int(1, 3) }, () => ({ categoryId: r.pick(cats), amount: amount() }));
  const two = () => {
    const from = r.pick(OWN);
    let to = r.pick(OWN);
    while (to === from) to = r.pick(OWN);
    return [from, to] as const;
  };
  switch (r.int(0, 11)) {
    case 0: case 1: return { type: "expense", fromAccountId: r.pick(OWN), lines: lines(EXPENSE) };
    case 2: return { type: "income", toAccountId: r.pick(OWN), lines: lines(INCOME) };
    case 3: { const [f, t] = two(); return { type: "transfer", fromAccountId: f, toAccountId: t, amount: amount() }; }
    case 4: case 5: return { type: "card_purchase", cardAccountId: r.pick(CARD), lines: lines(EXPENSE) };
    case 6: return { type: "card_payment", fromAccountId: r.pick(OWN), cardAccountId: r.pick(CARD), amount: amount() };
    case 7: return { type: "card_refund", cardAccountId: r.pick(CARD), lines: lines(EXPENSE) };
    case 8: return { type: "loan_borrow", toAccountId: r.pick(OWN), loanAccountId: "loan", amount: amount() };
    case 9: return { type: "loan_repay", fromAccountId: r.pick(OWN), loanAccountId: "loan", principal: amount(), interest: r.int(0, 1) ? r.int(1, 5_000_00) : undefined, interestCategoryId: "interest" };
    case 10: return { type: "loan_give", fromAccountId: r.pick(OWN), loanAccountId: "lent", amount: amount() };
    default: return { type: "loan_collect", toAccountId: r.pick(OWN), loanAccountId: "lent", principal: amount(), interest: r.int(0, 1) ? r.int(1, 2_000_00) : undefined, interestCategoryId: "interest_in" };
  }
}

interface World {
  ledger: Ledger;
  drafts: { id: string; date: string; draft: EntryDraft; live: boolean }[];
}

function randomLedger(seed: number, size = 60): World {
  const r = rng(seed);
  const entries: JournalEntry[] = [];
  const postings: Posting[] = [];
  const drafts: World["drafts"] = [];
  const add = (date: string, draft: EntryDraft, status: "posted" | "void" = "posted", deleted = false) => {
    const id = `${seed}-${entries.length}`;
    entries.push({
      ...base, id, type: draft.type, occurred_on: date, occurred_at: null, description: null, payee_or_source: null, reference: null,
      notes: null, payment_method: null, recurring_rule_id: null, recurrence_date: null, import_batch_id: null, import_hash: null,
      status, created_at: `${date}T10:00:00Z`, deleted_at: deleted ? "2026-11-01T00:00:00Z" : null,
    });
    for (const p of buildPostings(draft, "PKR")) postings.push({ ...p, entry_id: id } as Posting);
    drafts.push({ id, date, draft, live: status === "posted" && !deleted });
  };
  for (const a of OWN) if (r.int(0, 1)) add("2025-01-01", { type: "opening_balance", accountId: a, equityAccountId: "eq", amount: r.int(1, 500_000_00) });
  for (let i = 0; i < size; i++) {
    const date = `2025-${String(r.int(1, 12)).padStart(2, "0")}-${String(r.int(1, 28)).padStart(2, "0")}`;
    const roll = r.next();
    add(date, randomDraft(r), roll < 0.05 ? "void" : "posted", roll > 0.95);
  }
  return { ledger: { accounts: ACCOUNTS, categories: CATEGORIES, entries, postings, cards: CARDS }, drafts };
}

const SEEDS = Array.from({ length: 300 }, (_, i) => 1000 + i);
const YEAR = { from: "2025-01-01", to: "2025-12-31" };
const MONTHS = Array.from({ length: 12 }, (_, i) => `2025-${String(i + 1).padStart(2, "0")}`);

/** What the drafts say income and spending should be, worked out directly from what was entered. */
function expected(drafts: World["drafts"]) {
  let income = 0;
  let expense = 0;
  let opening = 0;
  for (const { draft: d, live } of drafts) {
    if (!live) continue;
    switch (d.type) {
      case "income": income += d.lines.reduce((s, l) => s + l.amount, 0); break;
      case "expense": case "card_purchase": expense += d.lines.reduce((s, l) => s + l.amount, 0); break;
      case "card_refund": expense -= d.lines.reduce((s, l) => s + l.amount, 0); break;
      case "loan_repay": expense += d.interest ?? 0; break;
      case "loan_collect": income += d.interest ?? 0; break;
      case "opening_balance": opening += d.amount; break;
      default: break; // transfers, card payments, loan principal: own money moving
    }
  }
  return { income, expense, opening };
}

describe.each(SEEDS)("random ledger, seed %i", (seed) => {
  const { ledger, drafts } = randomLedger(seed);
  const live = livePostings(ledger);

  it("every entry balances to zero", () => {
    const sums = new Map<string, number>();
    for (const p of ledger.postings) {
      expect(Number.isInteger(p.amount)).toBe(true);
      sums.set(p.entry_id, (sums.get(p.entry_id) ?? 0) + p.amount);
    }
    for (const s of sums.values()) expect(s).toBe(0);
  });

  it("income and spending are exactly the category lines; transfers, card payments and loan principal never count", () => {
    const want = expected(drafts);
    const got = periodTotals(live, CATEGORIES, YEAR.from, YEAR.to, "PKR");
    expect(got.income).toBe(want.income);
    expect(got.expense).toBe(want.expense);
    // the same ledger without any money-moving entries has the same totals
    const moving = new Set(["transfer", "card_payment", "loan_borrow", "loan_give"]);
    const keep = new Set(ledger.entries.filter((e) => !moving.has(e.type)).map((e) => e.id));
    const without = periodTotals(live.filter((p) => keep.has(p.entry_id)), CATEGORIES, YEAR.from, YEAR.to, "PKR");
    expect(without).toEqual(got);
  });

  it("net worth is opening balances plus income minus spending", () => {
    const want = expected(drafts);
    const sheet = balanceSheet(ACCOUNTS, accountBalances(live, YEAR.to), "PKR");
    expect(sheet.netWorth).toBe(want.opening + want.income - want.expense);
    expect(sheet.totalAssets - sheet.totalLiabilities).toBe(sheet.netWorth);
  });

  it("balances do not depend on the order entries were recorded", () => {
    const shuffled = { ...ledger, entries: [...ledger.entries].reverse(), postings: [...ledger.postings].reverse() };
    expect([...accountBalances(livePostings(shuffled), YEAR.to)].sort()).toEqual([...accountBalances(live, YEAR.to)].sort());
  });

  it("a card's balance is purchases minus refunds minus payments, each counted once", () => {
    const balances = accountBalances(live, YEAR.to);
    for (const c of CARD) {
      let owed = 0;
      for (const { draft: d, live: on } of drafts) {
        if (!on) continue;
        if (d.type === "card_purchase" && d.cardAccountId === c) owed += d.lines.reduce((s, l) => s + l.amount, 0);
        if (d.type === "card_refund" && d.cardAccountId === c) owed -= d.lines.reduce((s, l) => s + l.amount, 0);
        if (d.type === "card_payment" && d.cardAccountId === c) owed -= d.amount;
      }
      expect(-(balances.get(c) ?? 0)).toBe(owed);
    }
  });

  it("months add up to the year, and every report agrees", () => {
    const months = monthlyTotals(live, CATEGORIES, MONTHS, "PKR");
    const year = periodTotals(live, CATEGORIES, YEAR.from, YEAR.to, "PKR");
    expect(months.reduce((s, m) => s + m.income, 0)).toBe(year.income);
    expect(months.reduce((s, m) => s + m.expense, 0)).toBe(year.expense);

    const input = (from: string, to: string): ReportInput => ({ ledger, live, categories: CATEGORIES, currency: "PKR", today: "2026-01-15", from, to, label: "", kindLabel: (k) => k });
    const fig = (r: ReturnType<typeof buildReport>, label: string) => r.figures.find((f) => f.label === label)?.value;
    const annual = buildReport("annual", input(YEAR.from, YEAR.to));
    expect(fig(annual, "Income")).toBe(year.income);
    expect(fig(annual, "Spending")).toBe(year.expense);
    expect(fig(buildReport("daily", input(YEAR.from, YEAR.to)), "Spending")).toBe(year.expense);
    expect(fig(buildReport("categories", input(YEAR.from, YEAR.to)), "Spending")).toBe(year.expense);

    const m = MONTHS[seed % 12];
    const monthly = buildReport("monthly", input(`${m}-01`, `${m}-28`));
    expect(fig(monthly, "Spending")).toBe(months[seed % 12].expense);

    const sheet = balanceSheet(ACCOUNTS, accountBalances(live, YEAR.to), "PKR");
    const accounts = buildReport("accounts", input(YEAR.from, YEAR.to));
    expect(fig(accounts, "Net worth")).toBe(sheet.netWorth);
    const nw = buildReport("networth", input("2025-12-01", YEAR.to));
    expect(nw.tables[0].rows.at(-1)?.net).toBe(sheet.netWorth);
    const savings = buildReport("savings", input("2025-12-01", YEAR.to));
    expect(fig(savings, "Saved in 12 months")).toBe(year.income - year.expense);
  });
});

describe("amounts entered", () => {
  it("are refused unless they are whole, positive minor units", () => {
    for (const bad of [0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(() => buildPostings({ type: "expense", fromAccountId: "bank", lines: [{ categoryId: "food", amount: bad }] }, "PKR")).toThrow();
      expect(() => buildPostings({ type: "transfer", fromAccountId: "bank", toAccountId: "cash", amount: bad }, "PKR")).toThrow();
    }
  });

  it("stay exact at large sizes (no floating point drift)", () => {
    const huge = 9_000_000_000_00; // Rs. 9 billion
    const p = buildPostings({ type: "income", toAccountId: "bank", lines: [{ categoryId: "salary", amount: huge }, { categoryId: "bonus", amount: 1 }] }, "PKR");
    expect(p.reduce((s, x) => s + x.amount, 0)).toBe(0);
    expect(p[0].amount).toBe(huge + 1);
  });
});
