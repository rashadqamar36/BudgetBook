/**
 * Dashboard and report figures, calculated from the ledger and nothing else.
 *
 * Rules that keep the numbers honest (see docs/ARCHITECTURE.md):
 * - A balance is the sum of an account's postings. Nothing is stored or cached.
 * - Income is only what lands in income categories; spending is only what lands in
 *   expense categories. Transfers, card payments, loan principal and opening
 *   balances have no category lines, so they can never count as either.
 * - A card purchase is spending once, when it happens. Paying the card later moves
 *   money between two accounts and is not spending again.
 * - Refunds post back to the expense category and reduce spending.
 * - Deleted and void entries are ignored everywhere.
 * - Figures are in the base currency. Lines in another currency are left out and
 *   reported, never converted with a made-up rate.
 */
import { accountClassOf, CASH_LIKE_KINDS, type Account, type AccountKind, type Budget, type Category, type CreditCardDetails, type EntryType, type JournalEntry, type Posting, type RecurringRule } from "./types";
import {
  addDaysIso,
  daysBetween,
  monthEnd,
  monthKey,
  monthsBetween,
  shiftMonth,
  type IsoDate,
} from "./periods";

export interface Ledger {
  accounts: Account[];
  categories: Category[];
  entries: JournalEntry[];
  postings: Posting[];
  budgets?: Budget[];
  cards?: CreditCardDetails[];
  rules?: RecurringRule[];
}

/** A posting joined to its live entry. */
export interface LivePosting extends Posting {
  occurred_on: IsoDate;
  type: EntryType;
}

export function isLiveEntry(e: Pick<JournalEntry, "deleted_at" | "status">): boolean {
  return !e.deleted_at && e.status !== "void";
}

/** Postings of live entries, each carrying its entry's date and type. */
export function livePostings(ledger: Pick<Ledger, "entries" | "postings">): LivePosting[] {
  const live = new Map<string, JournalEntry>();
  for (const e of ledger.entries) if (isLiveEntry(e)) live.set(e.id, e);
  const out: LivePosting[] = [];
  for (const p of ledger.postings) {
    const e = live.get(p.entry_id);
    if (e) out.push({ ...p, occurred_on: e.occurred_on, type: e.type });
  }
  return out;
}

// ---------------------------------------------------------------------------
// Balances
// ---------------------------------------------------------------------------

/** Signed balance per account (debit positive) from every posting dated on or before `asOf`. */
export function accountBalances(postings: LivePosting[], asOf: IsoDate): Map<string, number> {
  const out = new Map<string, number>();
  for (const p of postings) {
    if (!p.account_id || p.occurred_on > asOf) continue;
    out.set(p.account_id, (out.get(p.account_id) ?? 0) + p.amount);
  }
  return out;
}

const BANK_KINDS: readonly AccountKind[] = ["bank", "savings", "current"];

export interface BalanceSheet {
  totalAssets: number;
  totalLiabilities: number;
  netWorth: number;
  bank: number;
  cash: number;
  cardOutstanding: number;
  /** Accounts in another currency, not included in the totals. */
  otherCurrencyAccounts: number;
}

/** User-facing accounts: not deleted, not the hidden opening-balance equity account. */
export function visibleAccounts(accounts: Account[]): Account[] {
  return accounts.filter((a) => !a.deleted_at && !a.is_system && a.kind !== "equity");
}

/**
 * Assets are what you own (positive balances of asset accounts). Liabilities are
 * what you owe, shown as positive numbers (a card balance of -5,000 is 5,000 owed).
 * Archived accounts still count while they hold a balance.
 */
export function balanceSheet(accounts: Account[], balances: Map<string, number>, currency: string): BalanceSheet {
  const s: BalanceSheet = { totalAssets: 0, totalLiabilities: 0, netWorth: 0, bank: 0, cash: 0, cardOutstanding: 0, otherCurrencyAccounts: 0 };
  for (const a of visibleAccounts(accounts)) {
    if (a.currency !== currency) {
      s.otherCurrencyAccounts++;
      continue;
    }
    const bal = balances.get(a.id) ?? 0;
    // From the kind, not the server's generated `class` column: an account created
    // on this device has no class until its first sync.
    const cls = accountClassOf(a.kind);
    if (cls === "asset") {
      s.totalAssets += bal;
      if (BANK_KINDS.includes(a.kind)) s.bank += bal;
      if (a.kind === "cash") s.cash += bal;
    } else if (cls === "liability") {
      s.totalLiabilities += -bal;
      if (a.kind === "credit_card") s.cardOutstanding += -bal;
    }
  }
  s.netWorth = s.totalAssets - s.totalLiabilities;
  return s;
}

/** What an account balance means to a person: money held for assets, money owed for liabilities. */
export function displayBalance(account: Pick<Account, "kind">, signed: number): number {
  return accountClassOf(account.kind) === "liability" ? -signed : signed;
}

// ---------------------------------------------------------------------------
// Income and spending
// ---------------------------------------------------------------------------

export interface PeriodTotals {
  income: number;
  expense: number;
  /** income - expense */
  savings: number;
  /** savings / income, or null when there was no income */
  savingsRate: number | null;
  /** Category lines in another currency that were left out. */
  otherCurrencyLines: number;
}

function inRange(date: IsoDate, from: IsoDate, to: IsoDate) {
  return date >= from && date <= to;
}

export function periodTotals(
  postings: LivePosting[],
  categories: Category[],
  from: IsoDate,
  to: IsoDate,
  currency: string,
): PeriodTotals {
  const kindOf = new Map(categories.map((c) => [c.id, c.kind]));
  let income = 0;
  let expense = 0;
  let otherCurrencyLines = 0;
  for (const p of postings) {
    if (!p.category_id || !inRange(p.occurred_on, from, to)) continue;
    if (p.currency !== currency) {
      otherCurrencyLines++;
      continue;
    }
    const kind = kindOf.get(p.category_id);
    if (kind === "income") income += -p.amount;
    else if (kind === "expense") expense += p.amount;
  }
  const savings = income - expense;
  return { income, expense, savings, savingsRate: income > 0 ? savings / income : null, otherCurrencyLines };
}

export interface MonthPoint {
  month: string; // YYYY-MM
  income: number;
  expense: number;
}

/** Income and spending per calendar month. */
export function monthlyTotals(postings: LivePosting[], categories: Category[], months: string[], currency: string): MonthPoint[] {
  const kindOf = new Map(categories.map((c) => [c.id, c.kind]));
  const byMonth = new Map(months.map((m) => [m, { month: m, income: 0, expense: 0 }]));
  for (const p of postings) {
    if (!p.category_id || p.currency !== currency) continue;
    const point = byMonth.get(monthKey(p.occurred_on));
    if (!point) continue;
    const kind = kindOf.get(p.category_id);
    if (kind === "income") point.income += -p.amount;
    else if (kind === "expense") point.expense += p.amount;
  }
  return months.map((m) => byMonth.get(m)!);
}

/**
 * The months to show in the income-versus-spending chart: the months of the period
 * when it covers two or more, otherwise the six months ending with it.
 */
export function chartMonths(from: IsoDate, to: IsoDate, max = 24): string[] {
  const months = monthsBetween(from, to);
  if (months.length >= 2) return months.slice(-max);
  const last = monthKey(to);
  return Array.from({ length: 6 }, (_, i) => shiftMonth(last, i - 5));
}

/** Running total of spending for each day of the range (index 0 is `from`). */
export function cumulativeSpending(
  postings: LivePosting[],
  categories: Category[],
  from: IsoDate,
  to: IsoDate,
  currency: string,
): number[] {
  const days = daysBetween(from, to) + 1;
  if (days <= 0) return [];
  const expense = new Set(categories.filter((c) => c.kind === "expense").map((c) => c.id));
  const daily = new Array<number>(days).fill(0);
  for (const p of postings) {
    if (!p.category_id || !expense.has(p.category_id) || p.currency !== currency) continue;
    if (!inRange(p.occurred_on, from, to)) continue;
    daily[daysBetween(from, p.occurred_on)] += p.amount;
  }
  for (let i = 1; i < days; i++) daily[i] += daily[i - 1];
  return daily;
}

/** Maps each category to its top-level parent (or itself). */
function topLevel(categories: Category[]): Map<string, Category> {
  const byId = new Map(categories.map((c) => [c.id, c]));
  const out = new Map<string, Category>();
  for (const c of categories) {
    let top = c;
    const seen = new Set<string>();
    while (top.parent_id && byId.has(top.parent_id) && !seen.has(top.id)) {
      seen.add(top.id);
      top = byId.get(top.parent_id)!;
    }
    out.set(c.id, top);
  }
  return out;
}

export interface CategorySlice {
  /** null for the "Other" group */
  categoryId: string | null;
  name: string;
  color: string | null;
  amount: number;
  /** Share of total spending, 0..1 */
  share: number;
}

/** Spending by top-level category, largest first; the tail folds into "Other". */
export function categoryBreakdown(
  postings: LivePosting[],
  categories: Category[],
  from: IsoDate,
  to: IsoDate,
  currency: string,
  limit = 6,
): { slices: CategorySlice[]; total: number } {
  const tops = topLevel(categories);
  const sums = new Map<string, number>();
  for (const p of postings) {
    if (!p.category_id || p.currency !== currency || !inRange(p.occurred_on, from, to)) continue;
    const top = tops.get(p.category_id);
    if (!top || top.kind !== "expense") continue;
    sums.set(top.id, (sums.get(top.id) ?? 0) + p.amount);
  }
  // A category whose refunds outweigh its spending has nothing to show.
  const rows = [...sums.entries()].filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1]);
  const total = rows.reduce((s, [, v]) => s + v, 0);
  if (total === 0) return { slices: [], total: 0 };
  const head = rows.length > limit ? rows.slice(0, limit - 1) : rows;
  const tail = rows.length > limit ? rows.slice(limit - 1) : [];
  const byId = new Map(categories.map((c) => [c.id, c]));
  const slices: CategorySlice[] = head.map(([id, amount]) => ({
    categoryId: id,
    name: byId.get(id)?.name ?? "Unknown",
    color: byId.get(id)?.color ?? null,
    amount,
    share: amount / total,
  }));
  if (tail.length) {
    const amount = tail.reduce((s, [, v]) => s + v, 0);
    slices.push({ categoryId: null, name: `Other (${tail.length})`, color: null, amount, share: amount / total });
  }
  return { slices, total };
}

// ---------------------------------------------------------------------------
// Budgets
// ---------------------------------------------------------------------------

export interface BudgetUtilization {
  budgeted: number;
  spent: number;
  /** spent / budgeted, or null with no budgets */
  ratio: number | null;
  months: number;
  overBudget: number;
  nearLimit: number;
  count: number;
}

/**
 * Budgets for every month that overlaps the period, against spending in that whole
 * month. A budget on a parent category covers its subcategories.
 */
export function budgetUtilization(
  postings: LivePosting[],
  categories: Category[],
  budgets: Budget[],
  from: IsoDate,
  to: IsoDate,
  currency: string,
): BudgetUtilization {
  const months = new Set(monthsBetween(from, to));
  const live = budgets.filter((b) => !b.deleted_at && months.has(monthKey(b.month)));
  const result: BudgetUtilization = { budgeted: 0, spent: 0, ratio: null, months: months.size, overBudget: 0, nearLimit: 0, count: live.length };
  if (!live.length) return result;

  // category -> every ancestor (inclusive), so spending rolls up to budgeted parents
  const byId = new Map(categories.map((c) => [c.id, c]));
  const ancestors = (id: string): string[] => {
    const out: string[] = [];
    let cur = byId.get(id);
    while (cur && !out.includes(cur.id)) {
      out.push(cur.id);
      cur = cur.parent_id ? byId.get(cur.parent_id) : undefined;
    }
    return out;
  };
  const spentBy = new Map<string, number>(); // `${month}|${category}` -> spent
  for (const p of postings) {
    if (!p.category_id || p.currency !== currency) continue;
    const m = monthKey(p.occurred_on);
    if (!months.has(m) || byId.get(p.category_id)?.kind !== "expense") continue;
    for (const cid of ancestors(p.category_id)) {
      const k = `${m}|${cid}`;
      spentBy.set(k, (spentBy.get(k) ?? 0) + p.amount);
    }
  }
  // Totals use only the outermost budgets, so a parent and its subcategory budgets
  // never count the same spending (or the same money) twice.
  const budgeted = new Set(live.map((b) => `${monthKey(b.month)}|${b.category_id}`));
  for (const b of live) {
    const m = monthKey(b.month);
    const spent = Math.max(0, spentBy.get(`${m}|${b.category_id}`) ?? 0);
    const nested = ancestors(b.category_id).slice(1).some((a) => budgeted.has(`${m}|${a}`));
    if (!nested) {
      result.budgeted += b.amount;
      result.spent += spent;
    }
    if (spent > b.amount) result.overBudget++;
    else if (spent * 100 >= b.amount * b.alert_at_pct) result.nearLimit++;
  }
  result.ratio = result.budgeted > 0 ? result.spent / result.budgeted : null;
  return result;
}

// ---------------------------------------------------------------------------
// Transactions as a person reads them
// ---------------------------------------------------------------------------

export const ENTRY_LABELS: Readonly<Record<EntryType, string>> = {
  expense: "Expense",
  income: "Income",
  transfer: "Transfer",
  card_purchase: "Card purchase",
  card_payment: "Card payment",
  card_refund: "Card refund",
  loan_borrow: "Loan received",
  loan_repay: "Loan repayment",
  loan_give: "Loan given",
  loan_collect: "Loan collected",
  opening_balance: "Opening balance",
  adjustment: "Balance adjustment",
};

export interface EntrySummary {
  id: string;
  type: EntryType;
  date: IsoDate;
  title: string;
  detail: string;
  /** Positive amount to display */
  amount: number;
  currency: string;
  /** in: income or refund; out: spending; move: between your own accounts */
  direction: "in" | "out" | "move";
  pending: boolean;
}

export function summarizeEntry(
  entry: JournalEntry & { _pending?: 0 | 1 },
  postings: Posting[],
  accounts: Map<string, Pick<Account, "name" | "is_system">>,
  categories: Map<string, Pick<Category, "name">>,
): EntrySummary {
  const catLines = postings.filter((p) => p.category_id);
  const acctLines = postings.filter((p) => p.account_id && !accounts.get(p.account_id)?.is_system);
  const catNames = catLines.map((p) => categories.get(p.category_id!)?.name ?? "Category");
  const acctName = (p?: Posting) => (p ? accounts.get(p.account_id!)?.name ?? "Account" : "");
  const from = acctLines.find((p) => p.amount < 0);
  const to = acctLines.find((p) => p.amount > 0);
  const currency = postings[0]?.currency ?? "PKR";

  let amount: number;
  let direction: EntrySummary["direction"];
  let detail: string;
  switch (entry.type) {
    case "expense":
    case "card_purchase":
      amount = catLines.reduce((s, p) => s + p.amount, 0);
      direction = "out";
      detail = [catNames.join(", "), acctName(from)].filter(Boolean).join(" · ");
      break;
    case "income":
    case "card_refund":
      amount = -catLines.reduce((s, p) => s + p.amount, 0);
      direction = "in";
      detail = [catNames.join(", "), acctName(to)].filter(Boolean).join(" · ");
      break;
    case "opening_balance":
    case "adjustment":
      amount = Math.abs(acctLines[0]?.amount ?? 0);
      direction = "move";
      detail = acctName(acctLines[0]);
      break;
    default:
      // transfers, card payments and loans: the size of the money movement
      amount = Math.max(...acctLines.map((p) => Math.abs(p.amount)), 0);
      direction = "move";
      detail = from && to ? `${acctName(from)} → ${acctName(to)}` : acctName(from ?? to);
  }
  const title = entry.description || entry.payee_or_source || (catNames.length === 1 ? catNames[0] : ENTRY_LABELS[entry.type]);
  return { id: entry.id, type: entry.type, date: entry.occurred_on, title, detail, amount, currency, direction, pending: entry._pending === 1 };
}

/** Most recent live entries first: by date, then by when they were entered. */
export function recentEntries<T extends JournalEntry>(entries: T[], limit: number): T[] {
  return entries
    .filter(isLiveEntry)
    .sort((a, b) => (a.occurred_on === b.occurred_on ? (b.created_at ?? "").localeCompare(a.created_at ?? "") || b.id.localeCompare(a.id) : b.occurred_on.localeCompare(a.occurred_on)))
    .slice(0, limit);
}

// ---------------------------------------------------------------------------
// Upcoming bills
// ---------------------------------------------------------------------------

function daysInMonth(key: string): number {
  return Number(monthEnd(key).slice(8, 10));
}

/** The given day in a month, moved back to the month's last day when it is shorter. */
export function dayInMonth(key: string, day: number): IsoDate {
  return `${key}-${String(Math.min(day, daysInMonth(key))).padStart(2, "0")}`;
}

/** Occurrence dates of a recurring rule between two dates, inclusive. */
export function occurrencesBetween(
  rule: Pick<RecurringRule, "freq" | "interval_count" | "by_month_day" | "start_date" | "end_date">,
  from: IsoDate,
  to: IsoDate,
): IsoDate[] {
  const out: IsoDate[] = [];
  const step = Math.max(1, rule.interval_count || 1);
  const last = rule.end_date && rule.end_date < to ? rule.end_date : to;
  const start = rule.start_date;
  for (let n = 0; n < 10_000; n++) {
    let date: IsoDate;
    switch (rule.freq) {
      case "daily":
        date = addDaysIso(start, n * step);
        break;
      case "weekly":
        date = addDaysIso(start, n * step * 7);
        break;
      case "monthly":
        date = dayInMonth(shiftMonth(monthKey(start), n * step), rule.by_month_day ?? Number(start.slice(8, 10)));
        break;
      case "yearly":
        date = dayInMonth(shiftMonth(monthKey(start), n * step * 12), Number(start.slice(8, 10)));
        break;
    }
    if (date > last) break;
    if (date >= from && date >= start) out.push(date);
  }
  return out;
}

export interface UpcomingBill {
  key: string;
  kind: "recurring" | "card";
  title: string;
  dueOn: IsoDate;
  amount: number;
  overdue: boolean;
  /** For cards: the account; for recurring: the rule */
  sourceId: string;
}

const BILL_TYPES: readonly EntryType[] = ["expense", "card_purchase", "card_payment", "loan_repay"];

function templateAmount(rule: RecurringRule): number {
  const lines = rule.template?.postings ?? [];
  if (rule.template?.type === "expense" || rule.template?.type === "card_purchase") {
    return lines.filter((p) => p.category_id && p.amount > 0).reduce((s, p) => s + p.amount, 0);
  }
  return lines.reduce((m, p) => Math.max(m, Math.abs(p.amount)), 0);
}

/** The card statement that closed most recently, on or before today. */
export function lastStatementDate(statementDay: number, today: IsoDate): IsoDate {
  const thisMonth = dayInMonth(monthKey(today), statementDay);
  return thisMonth <= today ? thisMonth : dayInMonth(shiftMonth(monthKey(today), -1), statementDay);
}

export function statementDueDate(card: Pick<CreditCardDetails, "due_day" | "due_days_after_statement">, closedOn: IsoDate): IsoDate {
  if (card.due_days_after_statement) return addDaysIso(closedOn, card.due_days_after_statement);
  const day = card.due_day ?? 1;
  const sameMonth = dayInMonth(monthKey(closedOn), day);
  return sameMonth > closedOn ? sameMonth : dayInMonth(shiftMonth(monthKey(closedOn), 1), day);
}

/**
 * Bills due in the next `days` days, plus ones already late:
 * - recurring payments not yet entered (reminder rules, and auto rules still to run)
 * - credit card statements with money still owed after any payments
 */
export function upcomingBills(ledger: Ledger, postings: LivePosting[], today: IsoDate, days = 30): UpcomingBill[] {
  const until = addDaysIso(today, days);
  const lookback = addDaysIso(today, -days);
  const bills: UpcomingBill[] = [];

  // Recurring rules
  const entered = new Set(
    ledger.entries.filter((e) => !e.deleted_at && e.recurring_rule_id).map((e) => `${e.recurring_rule_id}|${e.recurrence_date}`),
  );
  for (const rule of ledger.rules ?? []) {
    if (rule.deleted_at || rule.paused_at || !BILL_TYPES.includes(rule.template?.type)) continue;
    const amount = templateAmount(rule);
    const from = rule.mode === "remind" ? lookback : today;
    for (const date of occurrencesBetween(rule, from, until)) {
      if (entered.has(`${rule.id}|${date}`)) continue;
      bills.push({
        key: `rule:${rule.id}:${date}`,
        kind: "recurring",
        title: rule.description || rule.template?.description || ENTRY_LABELS[rule.template.type],
        dueOn: date,
        amount,
        overdue: date < today,
        sourceId: rule.id,
      });
    }
  }

  // Credit card statements
  const accounts = new Map(ledger.accounts.map((a) => [a.id, a]));
  for (const card of ledger.cards ?? []) {
    const account = accounts.get(card.id);
    if (card.deleted_at || !account || account.deleted_at || account.archived_at) continue;
    const closedOn = lastStatementDate(card.statement_day, today);
    const dueOn = statementDueDate(card, closedOn);
    if (dueOn > until) continue;
    let owedAtClose = 0;
    let paidSince = 0;
    for (const p of postings) {
      if (p.account_id !== card.id) continue;
      if (p.occurred_on <= closedOn) owedAtClose += -p.amount;
      else if (p.amount > 0 && p.occurred_on <= today) paidSince += p.amount;
    }
    const amount = owedAtClose - paidSince;
    if (amount <= 0) continue;
    bills.push({
      key: `card:${card.id}:${closedOn}`,
      kind: "card",
      title: `${account.name} statement`,
      dueOn,
      amount,
      overdue: dueOn < today,
      sourceId: card.id,
    });
  }

  return bills.sort((a, b) => a.dueOn.localeCompare(b.dueOn) || b.amount - a.amount);
}

/** Cash-like accounts (where money is paid from or into). */
export function isCashLike(kind: AccountKind): boolean {
  return CASH_LIKE_KINDS.includes(kind);
}

