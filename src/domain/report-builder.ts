/**
 * The reports module: every report as plain data (summary figures, tables and a
 * chart series), built from the ledger. The Reports screen draws it, and the PDF,
 * Excel and CSV exports write the same data, so a file always matches the screen.
 * Pure functions, unit tested.
 *
 * Money is in minor units of the base currency; percentages are fractions (0.25).
 * Only category lines count as income or spending, so transfers and card payments
 * never do, and a card purchase counts once, when it is made.
 */
import { cardSummary } from "./accounts";
import { addDaysIso, daysBetween, formatDay, monthEnd, monthKey, monthLabel, monthsBetween, monthStart, type IsoDate } from "./periods";
import { accountBalances, balanceSheet, displayBalance, monthlyTotals, periodTotals, visibleAccounts, type Ledger, type LivePosting } from "./reports";
import { accountClassOf, type Account, type AccountKind, type Category } from "./types";

export const REPORTS = {
  daily: { title: "Daily income and spending", period: "range" },
  monthly: { title: "Monthly summary", period: "month" },
  annual: { title: "Annual summary", period: "year" },
  categories: { title: "Spending by category", period: "range" },
  accounts: { title: "Account balances", period: "asOf" },
  cards: { title: "Credit card utilization", period: "asOf" },
  savings: { title: "Savings trend", period: "months" },
  networth: { title: "Net worth history", period: "months" },
} as const satisfies Record<string, { title: string; period: "range" | "month" | "year" | "asOf" | "months" }>;
export type ReportId = keyof typeof REPORTS;
export const REPORT_IDS = Object.keys(REPORTS) as ReportId[];

export type ColumnKind = "text" | "money" | "percent" | "number" | "date";
export type Cell = string | number | null;

export interface ReportColumn {
  key: string;
  label: string;
  kind: ColumnKind;
}

export interface ReportTable {
  title: string;
  columns: ReportColumn[];
  rows: Record<string, Cell>[];
  totals?: Record<string, Cell>;
}

export interface ReportFigure {
  label: string;
  value: Cell;
  kind: ColumnKind;
}

export interface ReportChart {
  title: string;
  kind: "columns" | "line";
  labels: string[];
  fullLabels: string[];
  series: { key: string; label: string; values: number[] }[];
}

export interface Report {
  id: ReportId;
  title: string;
  /** What the figures cover, e.g. "November 2026" or "As of 29 November 2026" */
  period: string;
  currency: string;
  figures: ReportFigure[];
  chart: ReportChart | null;
  tables: ReportTable[];
  notes: string[];
}

export interface ReportInput {
  ledger: Ledger;
  live: LivePosting[];
  categories: Category[];
  currency: string;
  today: IsoDate;
  /** range reports */
  from: IsoDate;
  to: IsoDate;
  /** Human label of from..to */
  label: string;
  kindLabel: (kind: AccountKind) => string;
}

/** Longest range the daily report lists, so a file stays readable. */
export const MAX_DAILY_DAYS = 366;

const money = (key: string, label: string): ReportColumn => ({ key, label, kind: "money" });
const text = (key: string, label: string): ReportColumn => ({ key, label, kind: "text" });
const pct = (key: string, label: string): ReportColumn => ({ key, label, kind: "percent" });

function kindOf(categories: Category[]) {
  return new Map(categories.map((c) => [c.id, c.kind]));
}

function savingsRate(income: number, expense: number): number | null {
  return income > 0 ? (income - expense) / income : null;
}

const NOTE_TRANSFERS = "Transfers and credit card payments move your own money, so they are not income or spending. Card purchases count when they are made.";

// ---------------------------------------------------------------------------
// Daily
// ---------------------------------------------------------------------------

export function dailyReport(input: ReportInput): Report {
  if (input.to < input.from) input = { ...input, to: input.from };
  const to = daysBetween(input.from, input.to) + 1 > MAX_DAILY_DAYS ? addDaysIso(input.from, MAX_DAILY_DAYS - 1) : input.to;
  const days = daysBetween(input.from, to) + 1;
  const kinds = kindOf(input.categories);
  const income = new Array<number>(days).fill(0);
  const spending = new Array<number>(days).fill(0);
  const entries = Array.from({ length: days }, () => new Set<string>());
  for (const p of input.live) {
    if (!p.category_id || p.currency !== input.currency || p.occurred_on < input.from || p.occurred_on > to) continue;
    const i = daysBetween(input.from, p.occurred_on);
    const k = kinds.get(p.category_id);
    if (k === "income") income[i] += -p.amount;
    else if (k === "expense") spending[i] += p.amount;
    else continue;
    entries[i].add(p.entry_id);
  }
  const dates = Array.from({ length: days }, (_, i) => addDaysIso(input.from, i));
  const rows = dates.map((d, i) => ({ date: d, income: income[i], spending: spending[i], net: income[i] - spending[i], count: entries[i].size }));
  const totalIn = income.reduce((s, v) => s + v, 0);
  const totalOut = spending.reduce((s, v) => s + v, 0);
  const active = rows.filter((r) => r.count > 0).length;
  const notes = [NOTE_TRANSFERS];
  if (to !== input.to) notes.unshift(`Shows the first ${MAX_DAILY_DAYS} days of the period.`);
  return {
    id: "daily",
    title: REPORTS.daily.title,
    period: input.label,
    currency: input.currency,
    figures: [
      { label: "Income", value: totalIn, kind: "money" },
      { label: "Spending", value: totalOut, kind: "money" },
      { label: "Net", value: totalIn - totalOut, kind: "money" },
      { label: "Average spending per day", value: Math.round(totalOut / days), kind: "money" },
    ],
    chart: days <= 62 ? {
      kind: "columns",
      title: "Income and spending by day",
      labels: dates.map((d) => String(Number(d.slice(8, 10)))),
      fullLabels: dates.map((d) => formatDay(d, "long")),
      series: [{ key: "income", label: "Income", values: income }, { key: "spending", label: "Spending", values: spending }],
    } : null,
    tables: [{
      title: `By day (${active} with transactions)`,
      columns: [{ key: "date", label: "Date", kind: "date" }, money("income", "Income"), money("spending", "Spending"), money("net", "Net"), { key: "count", label: "Transactions", kind: "number" }],
      rows,
      totals: { date: "Total", income: totalIn, spending: totalOut, net: totalIn - totalOut, count: rows.reduce((s, r) => s + r.count, 0) },
    }],
    notes,
  };
}

// ---------------------------------------------------------------------------
// Categories
// ---------------------------------------------------------------------------

interface CategoryRow {
  id: string;
  name: string;
  parent: string | null;
  amount: number;
  count: number;
}

function categoryRows(input: ReportInput, kind: "income" | "expense", from: IsoDate, to: IsoDate): { rows: CategoryRow[]; total: number } {
  const byId = new Map(input.categories.map((c) => [c.id, c]));
  const sums = new Map<string, { amount: number; entries: Set<string> }>();
  for (const p of input.live) {
    if (!p.category_id || p.currency !== input.currency || p.occurred_on < from || p.occurred_on > to) continue;
    const c = byId.get(p.category_id);
    if (!c || c.kind !== kind) continue;
    const s = sums.get(c.id) ?? { amount: 0, entries: new Set<string>() };
    s.amount += kind === "income" ? -p.amount : p.amount;
    s.entries.add(p.entry_id);
    sums.set(c.id, s);
  }
  const rows = [...sums.entries()].map(([id, s]) => {
    const c = byId.get(id)!;
    return { id, name: c.name, parent: c.parent_id ? byId.get(c.parent_id)?.name ?? null : null, amount: s.amount, count: s.entries.size };
  });
  // main categories by size, each followed by its subcategories
  const mainTotal = (r: CategoryRow) => {
    const main = r.parent ?? r.name;
    return rows.filter((x) => (x.parent ?? x.name) === main).reduce((s, x) => s + x.amount, 0);
  };
  rows.sort((a, b) => mainTotal(b) - mainTotal(a) || (a.parent ?? a.name).localeCompare(b.parent ?? b.name) || (a.parent ? 1 : 0) - (b.parent ? 1 : 0) || b.amount - a.amount);
  return { rows, total: rows.reduce((s, r) => s + r.amount, 0) };
}

export function categoriesReport(input: ReportInput): Report {
  const spend = categoryRows(input, "expense", input.from, input.to);
  const earn = categoryRows(input, "income", input.from, input.to);
  // main categories with their subcategories added in, for the chart
  const mains = new Map<string, number>();
  for (const r of spend.rows) mains.set(r.parent ?? r.name, (mains.get(r.parent ?? r.name) ?? 0) + r.amount);
  const top = [...mains.entries()].filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1]);
  const shown = top.slice(0, 8);
  const share = (amount: number, total: number) => (total > 0 ? amount / total : null);
  const cols = [text("category", "Category"), text("parent", "Inside"), money("amount", "Amount"), pct("share", "Share"), { key: "count", label: "Transactions", kind: "number" as const }];
  return {
    id: "categories",
    title: REPORTS.categories.title,
    period: input.label,
    currency: input.currency,
    figures: [
      { label: "Spending", value: spend.total, kind: "money" },
      { label: "Categories used", value: spend.rows.length, kind: "number" },
      { label: "Largest", value: top[0] ? top[0][0] : "None", kind: "text" },
      { label: "Income", value: earn.total, kind: "money" },
    ],
    chart: shown.length ? {
      kind: "columns",
      title: "Spending by main category",
      labels: shown.map(([n]) => n),
      fullLabels: shown.map(([n]) => n),
      series: [{ key: "spending", label: "Spending", values: shown.map(([, v]) => v) }],
    } : null,
    tables: [
      {
        title: "Spending",
        columns: cols,
        rows: spend.rows.map((r) => ({ category: r.name, parent: r.parent, amount: r.amount, share: share(r.amount, spend.total), count: r.count })),
        totals: { category: "Total", parent: null, amount: spend.total, share: spend.total > 0 ? 1 : null, count: spend.rows.reduce((s, r) => s + r.count, 0) },
      },
      {
        title: "Income",
        columns: cols,
        rows: earn.rows.map((r) => ({ category: r.name, parent: r.parent, amount: r.amount, share: share(r.amount, earn.total), count: r.count })),
        totals: { category: "Total", parent: null, amount: earn.total, share: earn.total > 0 ? 1 : null, count: earn.rows.reduce((s, r) => s + r.count, 0) },
      },
    ],
    notes: ["A refund lowers its category's spending.", NOTE_TRANSFERS],
  };
}

// ---------------------------------------------------------------------------
// Monthly and annual summaries
// ---------------------------------------------------------------------------

function balanceRows(input: ReportInput, asOf: IsoDate) {
  const balances = accountBalances(input.live, asOf);
  return visibleAccounts(input.ledger.accounts)
    .filter((a) => a.currency === input.currency && (!a.archived_at || (balances.get(a.id) ?? 0) !== 0) && (a.opening_date ?? "") <= asOf)
    .sort((a, b) => classOrder(a) - classOrder(b) || a.sort_order - b.sort_order || a.name.localeCompare(b.name))
    .map((a) => ({ account: a, signed: balances.get(a.id) ?? 0 }));
}

function classOrder(a: Pick<Account, "kind">): number {
  return accountClassOf(a.kind) === "asset" ? 0 : 1;
}

export function monthlyReport(input: ReportInput): Report {
  const month = monthKey(input.from);
  const from = monthStart(month);
  const to = monthEnd(month);
  const totals = periodTotals(input.live, input.categories, from, to, input.currency);
  const prevKey = monthKey(addDaysIso(from, -1));
  const prev = periodTotals(input.live, input.categories, monthStart(prevKey), monthEnd(prevKey), input.currency);
  const spend = categoryRows(input, "expense", from, to);
  const earn = categoryRows(input, "income", from, to);
  const asOf = to < input.today ? to : input.today;
  const sheetStart = balanceSheet(input.ledger.accounts, accountBalances(input.live, addDaysIso(from, -1)), input.currency);
  const sheetEnd = balanceSheet(input.ledger.accounts, accountBalances(input.live, asOf), input.currency);
  const change = (now: number, before: number) => (before !== 0 ? (now - before) / Math.abs(before) : null);
  return {
    id: "monthly",
    title: REPORTS.monthly.title,
    period: monthLabel(month, "long"),
    currency: input.currency,
    figures: [
      { label: "Income", value: totals.income, kind: "money" },
      { label: "Spending", value: totals.expense, kind: "money" },
      { label: "Saved", value: totals.savings, kind: "money" },
      { label: "Savings rate", value: totals.savingsRate, kind: "percent" },
      { label: "Net worth at month end", value: sheetEnd.netWorth, kind: "money" },
      { label: "Change in net worth", value: sheetEnd.netWorth - sheetStart.netWorth, kind: "money" },
    ],
    chart: null,
    tables: [
      {
        title: `Compared with ${monthLabel(prevKey, "long")}`,
        columns: [text("item", ""), money("now", monthLabel(month, "long")), money("before", monthLabel(prevKey, "long")), pct("change", "Change")],
        rows: [
          { item: "Income", now: totals.income, before: prev.income, change: change(totals.income, prev.income) },
          { item: "Spending", now: totals.expense, before: prev.expense, change: change(totals.expense, prev.expense) },
          { item: "Saved", now: totals.savings, before: prev.savings, change: change(totals.savings, prev.savings) },
        ],
      },
      {
        title: "Spending by category",
        columns: [text("category", "Category"), text("parent", "Inside"), money("amount", "Amount"), pct("share", "Share")],
        rows: spend.rows.map((r) => ({ category: r.name, parent: r.parent, amount: r.amount, share: spend.total > 0 ? r.amount / spend.total : null })),
        totals: { category: "Total", parent: null, amount: spend.total, share: spend.total > 0 ? 1 : null },
      },
      {
        title: "Income by category",
        columns: [text("category", "Category"), text("parent", "Inside"), money("amount", "Amount"), pct("share", "Share")],
        rows: earn.rows.map((r) => ({ category: r.name, parent: r.parent, amount: r.amount, share: earn.total > 0 ? r.amount / earn.total : null })),
        totals: { category: "Total", parent: null, amount: earn.total, share: earn.total > 0 ? 1 : null },
      },
      {
        title: `Balances on ${formatDay(asOf, "long")}`,
        columns: [text("account", "Account"), text("type", "Type"), money("balance", "Balance")],
        rows: balanceRows(input, asOf).map(({ account, signed }) => ({ account: account.name, type: input.kindLabel(account.kind), balance: displayBalance(account, signed) })),
      },
    ],
    notes: [NOTE_TRANSFERS, "Credit card and loan balances are what you owe."],
  };
}

function monthRows(input: ReportInput, months: string[]) {
  return monthlyTotals(input.live, input.categories, months, input.currency).map((m) => ({
    month: m.month,
    income: m.income,
    spending: m.expense,
    saved: m.income - m.expense,
    rate: savingsRate(m.income, m.expense),
  }));
}

export function annualReport(input: ReportInput): Report {
  const year = input.from.slice(0, 4);
  const months = monthsBetween(`${year}-01-01`, `${year}-12-31`);
  const rows = monthRows(input, months);
  const income = rows.reduce((s, r) => s + r.income, 0);
  const spending = rows.reduce((s, r) => s + r.spending, 0);
  const withActivity = rows.filter((r) => r.income || r.spending);
  const best = [...withActivity].sort((a, b) => b.saved - a.saved)[0];
  const spend = categoryRows(input, "expense", `${year}-01-01`, `${year}-12-31`);
  const prevYear = String(Number(year) - 1);
  const prev = periodTotals(input.live, input.categories, `${prevYear}-01-01`, `${prevYear}-12-31`, input.currency);
  const endOfYear = `${year}-12-31` < input.today ? `${year}-12-31` : input.today;
  const sheetEnd = balanceSheet(input.ledger.accounts, accountBalances(input.live, endOfYear), input.currency);
  const sheetStart = balanceSheet(input.ledger.accounts, accountBalances(input.live, `${prevYear}-12-31`), input.currency);
  return {
    id: "annual",
    title: REPORTS.annual.title,
    period: year,
    currency: input.currency,
    figures: [
      { label: "Income", value: income, kind: "money" },
      { label: "Spending", value: spending, kind: "money" },
      { label: "Saved", value: income - spending, kind: "money" },
      { label: "Savings rate", value: savingsRate(income, spending), kind: "percent" },
      { label: "Average monthly spending", value: withActivity.length ? Math.round(spending / withActivity.length) : 0, kind: "money" },
      { label: "Change in net worth", value: sheetEnd.netWorth - sheetStart.netWorth, kind: "money" },
    ],
    chart: {
      kind: "columns",
      title: "Income and spending by month",
      labels: months.map((m) => monthLabel(m)),
      fullLabels: months.map((m) => monthLabel(m, "long")),
      series: [{ key: "income", label: "Income", values: rows.map((r) => r.income) }, { key: "spending", label: "Spending", values: rows.map((r) => r.spending) }],
    },
    tables: [
      {
        title: "By month",
        columns: [text("month", "Month"), money("income", "Income"), money("spending", "Spending"), money("saved", "Saved"), pct("rate", "Savings rate")],
        rows: rows.map((r) => ({ ...r, month: monthLabel(r.month, "long") })),
        totals: { month: "Total", income, spending, saved: income - spending, rate: savingsRate(income, spending) },
      },
      {
        title: "Spending by category",
        columns: [text("category", "Category"), text("parent", "Inside"), money("amount", "Amount"), pct("share", "Share")],
        rows: spend.rows.map((r) => ({ category: r.name, parent: r.parent, amount: r.amount, share: spend.total > 0 ? r.amount / spend.total : null })),
        totals: { category: "Total", parent: null, amount: spend.total, share: spend.total > 0 ? 1 : null },
      },
      {
        title: `Compared with ${prevYear}`,
        columns: [text("item", ""), money("now", year), money("before", prevYear)],
        rows: [
          { item: "Income", now: income, before: prev.income },
          { item: "Spending", now: spending, before: prev.expense },
          { item: "Saved", now: income - spending, before: prev.savings },
        ],
      },
    ],
    notes: [best ? `Best month for saving: ${monthLabel(best.month, "long")}.` : "No income or spending recorded this year.", NOTE_TRANSFERS],
  };
}

// ---------------------------------------------------------------------------
// Balances, cards, trends
// ---------------------------------------------------------------------------

/** The as-of date of a balance report: the end of the chosen period, never after today. */
export function asOfDate(input: Pick<ReportInput, "to" | "today">): IsoDate {
  return input.to < input.today ? input.to : input.today;
}

export function accountsReport(input: ReportInput): Report {
  const asOf = asOfDate(input);
  const rows = balanceRows(input, asOf);
  const sheet = balanceSheet(input.ledger.accounts, accountBalances(input.live, asOf), input.currency);
  const other = visibleAccounts(input.ledger.accounts).filter((a) => a.currency !== input.currency).length;
  return {
    id: "accounts",
    title: REPORTS.accounts.title,
    period: `As of ${formatDay(asOf, "long")}`,
    currency: input.currency,
    figures: [
      { label: "Assets", value: sheet.totalAssets, kind: "money" },
      { label: "Liabilities", value: sheet.totalLiabilities, kind: "money" },
      { label: "Net worth", value: sheet.netWorth, kind: "money" },
      { label: "Cash and bank", value: sheet.bank + sheet.cash, kind: "money" },
    ],
    chart: null,
    tables: [
      {
        title: "What you have",
        columns: [text("account", "Account"), text("type", "Type"), text("bank", "Bank"), money("balance", "Balance")],
        rows: rows.filter((r) => accountClassOf(r.account.kind) === "asset").map(({ account, signed }) => ({ account: account.name, type: input.kindLabel(account.kind), bank: account.institution_name, balance: signed })),
        totals: { account: "Total", type: null, bank: null, balance: sheet.totalAssets },
      },
      {
        title: "What you owe",
        columns: [text("account", "Account"), text("type", "Type"), text("bank", "Bank"), money("balance", "Owed")],
        rows: rows.filter((r) => accountClassOf(r.account.kind) === "liability").map(({ account, signed }) => ({ account: account.name, type: input.kindLabel(account.kind), bank: account.institution_name, balance: -signed })),
        totals: { account: "Total", type: null, bank: null, balance: sheet.totalLiabilities },
      },
    ],
    notes: other ? [`${other} account${other === 1 ? " is" : "s are"} in another currency and not included.`] : [],
  };
}

export function cardsReport(input: ReportInput): Report {
  const asOf = asOfDate(input);
  const balances = accountBalances(input.live, asOf);
  const cards = new Map((input.ledger.cards ?? []).filter((c) => !c.deleted_at).map((c) => [c.id, c]));
  const accounts = visibleAccounts(input.ledger.accounts).filter((a) => a.kind === "credit_card" && a.currency === input.currency && (!a.archived_at || (balances.get(a.id) ?? 0) !== 0));
  const rows = accounts.map((a) => {
    const owed = Math.max(0, -(balances.get(a.id) ?? 0));
    const s = cardSummary(owed, cards.get(a.id)?.credit_limit ?? 0);
    return { card: a.name, limit: s.limit || null, owed, available: s.available, utilization: s.utilization };
  });
  const limit = rows.reduce((s, r) => s + (r.limit ?? 0), 0);
  const owed = rows.reduce((s, r) => s + r.owed, 0);
  const limitedOwed = rows.filter((r) => r.limit).reduce((s, r) => s + r.owed, 0);

  // month-end utilization over the last 12 months
  const months = monthsBetween(monthStart(monthKey(addDaysIso(asOf, -330))), asOf).slice(-12);
  const history = months.map((m) => {
    const end = monthEnd(m) < asOf ? monthEnd(m) : asOf;
    const b = accountBalances(input.live, end);
    const o = accounts.filter((a) => cards.get(a.id)?.credit_limit).reduce((s, a) => s + Math.max(0, -(b.get(a.id) ?? 0)), 0);
    return { month: m, owed: o, utilization: limit > 0 ? o / limit : null };
  });
  return {
    id: "cards",
    title: REPORTS.cards.title,
    period: `As of ${formatDay(asOf, "long")}`,
    currency: input.currency,
    figures: [
      { label: "Owed on cards", value: owed, kind: "money" },
      { label: "Total limit", value: limit, kind: "money" },
      { label: "Available", value: limit > 0 ? limit - limitedOwed : null, kind: "money" },
      { label: "Utilization", value: limit > 0 ? limitedOwed / limit : null, kind: "percent" },
    ],
    chart: limit > 0 && accounts.length ? {
      kind: "line",
      title: "Owed on cards at month end",
      labels: months.map((m) => monthLabel(m)),
      fullLabels: months.map((m) => monthLabel(m, "long")),
      series: [{ key: "owed", label: "Owed at month end", values: history.map((h) => h.owed) }],
    } : null,
    tables: [
      {
        title: "Cards",
        columns: [text("card", "Card"), money("limit", "Limit"), money("owed", "Owed"), money("available", "Available"), pct("utilization", "Utilization")],
        rows,
        totals: { card: "Total", limit: limit || null, owed, available: limit > 0 ? limit - limitedOwed : null, utilization: limit > 0 ? limitedOwed / limit : null },
      },
      {
        title: "Month-end utilization",
        columns: [text("month", "Month"), money("owed", "Owed"), pct("utilization", "Utilization")],
        rows: history.map((h) => ({ month: monthLabel(h.month, "long"), owed: h.owed, utilization: h.utilization })),
      },
    ],
    notes: ["Keeping utilization under 30% is generally considered healthy.", "Cards without a credit limit are left out of utilization."],
  };
}

/** The 12 (or `count`) months ending with the month of `to`. */
export function trailingMonths(to: IsoDate, count = 12): string[] {
  const end = monthKey(to);
  return monthsBetween(monthStart(monthKey(addDaysIso(monthStart(end), -31 * (count - 1)))), monthEnd(end)).slice(-count);
}

export function savingsReport(input: ReportInput): Report {
  const months = trailingMonths(asOfDate(input));
  const rows = monthRows(input, months);
  let running = 0;
  const cumulative = rows.map((r) => (running += r.saved));
  const income = rows.reduce((s, r) => s + r.income, 0);
  const spending = rows.reduce((s, r) => s + r.spending, 0);
  const active = rows.filter((r) => r.income || r.spending).length;
  return {
    id: "savings",
    title: REPORTS.savings.title,
    period: `${monthLabel(months[0], "long")} to ${monthLabel(months[months.length - 1], "long")}`,
    currency: input.currency,
    figures: [
      { label: "Saved in 12 months", value: income - spending, kind: "money" },
      { label: "Savings rate", value: savingsRate(income, spending), kind: "percent" },
      { label: "Average saved per month", value: active ? Math.round((income - spending) / active) : 0, kind: "money" },
      { label: "Months saving", value: `${rows.filter((r) => r.saved > 0).length} of ${months.length}`, kind: "text" },
    ],
    chart: {
      kind: "line",
      title: "Savings over time",
      labels: months.map((m) => monthLabel(m)),
      fullLabels: months.map((m) => monthLabel(m, "long")),
      series: [{ key: "cumulative", label: "Total saved", values: cumulative }, { key: "saved", label: "Saved that month", values: rows.map((r) => r.saved) }],
    },
    tables: [{
      title: "By month",
      columns: [text("month", "Month"), money("income", "Income"), money("spending", "Spending"), money("saved", "Saved"), pct("rate", "Savings rate"), money("cumulative", "Total saved")],
      rows: rows.map((r, i) => ({ ...r, month: monthLabel(r.month, "long"), cumulative: cumulative[i] })),
      totals: { month: "Total", income, spending, saved: income - spending, rate: savingsRate(income, spending), cumulative: null },
    }],
    notes: ["Saved is income minus spending. " + NOTE_TRANSFERS],
  };
}

export function netWorthReport(input: ReportInput): Report {
  const asOf = asOfDate(input);
  const months = trailingMonths(asOf);
  const points = months.map((m) => {
    const end = monthEnd(m) < asOf ? monthEnd(m) : asOf;
    const s = balanceSheet(input.ledger.accounts, accountBalances(input.live, end), input.currency);
    return { month: m, date: end, assets: s.totalAssets, liabilities: s.totalLiabilities, net: s.netWorth };
  });
  const first = points[0];
  const last = points[points.length - 1];
  return {
    id: "networth",
    title: REPORTS.networth.title,
    period: `${monthLabel(months[0], "long")} to ${monthLabel(months[months.length - 1], "long")}`,
    currency: input.currency,
    figures: [
      { label: "Net worth", value: last.net, kind: "money" },
      { label: "Change in 12 months", value: last.net - first.net, kind: "money" },
      { label: "Assets", value: last.assets, kind: "money" },
      { label: "Liabilities", value: last.liabilities, kind: "money" },
    ],
    chart: {
      kind: "line",
      title: "Net worth at month end",
      labels: months.map((m) => monthLabel(m)),
      fullLabels: months.map((m) => monthLabel(m, "long")),
      series: [{ key: "net", label: "Net worth", values: points.map((p) => p.net) }],
    },
    tables: [{
      title: "Month end",
      columns: [{ key: "date", label: "Date", kind: "date" }, money("assets", "Assets"), money("liabilities", "Liabilities"), money("net", "Net worth"), money("change", "Change")],
      rows: points.map((p, i) => ({ date: p.date, assets: p.assets, liabilities: p.liabilities, net: p.net, change: i ? p.net - points[i - 1].net : null })),
    }],
    notes: ["Net worth is what you have minus what you owe, on the last day of each month (today for this month)."],
  };
}

export function buildReport(id: ReportId, input: ReportInput): Report {
  switch (id) {
    case "daily": return dailyReport(input);
    case "monthly": return monthlyReport(input);
    case "annual": return annualReport(input);
    case "categories": return categoriesReport(input);
    case "accounts": return accountsReport(input);
    case "cards": return cardsReport(input);
    case "savings": return savingsReport(input);
    case "networth": return netWorthReport(input);
  }
}
