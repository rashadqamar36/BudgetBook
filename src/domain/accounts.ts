/**
 * Account history and credit card statements, calculated from the ledger.
 *
 * Amounts here are "as the person reads them": for an asset account, money in is
 * positive; for a credit card or other liability, a purchase raises what is owed
 * (positive) and a payment lowers it (negative).
 */
import { addDaysIso, monthKey, shiftMonth, type IsoDate } from "./periods";
import { dayInMonth, isLiveEntry, lastStatementDate, statementDueDate } from "./reports";
import { accountClassOf, type Account, type CreditCardDetails, type EntryType, type JournalEntry, type Posting } from "./types";

export interface HistoryRow {
  entryId: string;
  date: IsoDate;
  type: EntryType;
  /** Change to this account, as the person reads it */
  change: number;
  /** Balance (or amount owed) after this entry */
  balance: number;
}

function sign(account: Pick<Account, "kind">): 1 | -1 {
  return accountClassOf(account.kind) === "liability" ? -1 : 1;
}

function entryOrder(a: Pick<JournalEntry, "occurred_on" | "created_at" | "id">, b: Pick<JournalEntry, "occurred_on" | "created_at" | "id">) {
  return a.occurred_on.localeCompare(b.occurred_on) || (a.created_at ?? "").localeCompare(b.created_at ?? "") || a.id.localeCompare(b.id);
}

/** Every live entry that touched the account, oldest first, with the running balance. */
export function accountHistory(account: Pick<Account, "id" | "kind">, entries: JournalEntry[], postings: Posting[]): HistoryRow[] {
  const byEntry = new Map<string, number>();
  for (const p of postings) {
    if (p.account_id === account.id) byEntry.set(p.entry_id, (byEntry.get(p.entry_id) ?? 0) + p.amount);
  }
  const s = sign(account);
  let balance = 0;
  return entries
    .filter((e) => isLiveEntry(e) && byEntry.has(e.id))
    .sort(entryOrder)
    .map((e) => {
      const change = s * byEntry.get(e.id)!;
      balance += change;
      return { entryId: e.id, date: e.occurred_on, type: e.type, change, balance };
    });
}

/** Has the account any live transactions? (Then its type and currency are fixed.) */
export function hasTransactions(accountId: string, entries: JournalEntry[], postings: Posting[]): boolean {
  const live = new Set(entries.filter(isLiveEntry).map((e) => e.id));
  return postings.some((p) => p.account_id === accountId && live.has(p.entry_id));
}

/** The live opening balance entry of an account, if it has one. */
export function openingEntry(accountId: string, entries: JournalEntry[], postings: Posting[]): { entry: JournalEntry; amount: number } | null {
  const candidates = entries.filter((e) => isLiveEntry(e) && e.type === "opening_balance");
  for (const entry of candidates) {
    const line = postings.find((p) => p.entry_id === entry.id && p.account_id === accountId);
    if (line) return { entry, amount: line.amount };
  }
  return null;
}

// ---------------------------------------------------------------------------
// Credit cards
// ---------------------------------------------------------------------------

/** The statement date after `date` (the next close). */
export function nextStatementDate(statementDay: number, date: IsoDate): IsoDate {
  const thisMonth = dayInMonth(monthKey(date), statementDay);
  return thisMonth > date ? thisMonth : dayInMonth(shiftMonth(monthKey(date), 1), statementDay);
}

export interface CardStatement {
  /** First day of the cycle */
  from: IsoDate;
  /** Statement date (last day of the cycle); for the open cycle, the coming close */
  closesOn: IsoDate;
  dueOn: IsoDate;
  open: boolean;
  /** Owed when the cycle started */
  openingBalance: number;
  purchases: number;
  payments: number;
  /** Refunds and other credits */
  credits: number;
  /** Charges that are not purchases: fees, interest, adjustments */
  otherCharges: number;
  /** Owed at the close (or so far, for the open cycle) */
  closingBalance: number;
  /** Paid after the close, up to today */
  paidAfterClose: number;
  /** Still to pay of this statement; 0 when settled */
  remaining: number;
  entryIds: string[];
}

interface CardLine {
  entryId: string;
  date: IsoDate;
  type: EntryType;
  /** Signed posting amount on the card account (purchase negative) */
  amount: number;
}

function cardLines(cardId: string, entries: JournalEntry[], postings: Posting[]): CardLine[] {
  const live = new Map(entries.filter(isLiveEntry).map((e) => [e.id, e]));
  const out: CardLine[] = [];
  for (const p of postings) {
    if (p.account_id !== cardId) continue;
    const e = live.get(p.entry_id);
    if (e) out.push({ entryId: e.id, date: e.occurred_on, type: e.type, amount: p.amount });
  }
  return out.sort((a, b) => a.date.localeCompare(b.date));
}

function statementFor(
  card: Pick<CreditCardDetails, "id" | "due_day" | "due_days_after_statement">,
  lines: CardLine[],
  from: IsoDate,
  closesOn: IsoDate,
  today: IsoDate,
): CardStatement {
  let openingBalance = 0;
  let purchases = 0;
  let payments = 0;
  let credits = 0;
  let otherCharges = 0;
  let paidAfterClose = 0;
  const entryIds: string[] = [];
  const open = closesOn > today;
  for (const l of lines) {
    if (l.date < from) {
      openingBalance += -l.amount;
    } else if (l.date <= closesOn) {
      if (l.date > today) continue; // future-dated lines belong to no statement yet
      entryIds.push(l.entryId);
      if (l.amount < 0) {
        if (l.type === "card_purchase") purchases += -l.amount;
        else otherCharges += -l.amount;
      } else if (l.type === "card_payment") payments += l.amount;
      else credits += l.amount;
    } else if (!open && l.amount > 0 && l.date <= today) {
      paidAfterClose += l.amount;
    }
  }
  const closingBalance = openingBalance + purchases + otherCharges - payments - credits;
  return {
    from,
    closesOn,
    dueOn: statementDueDate(card, closesOn),
    open,
    openingBalance,
    purchases,
    payments,
    credits,
    otherCharges,
    closingBalance,
    paidAfterClose,
    remaining: open ? Math.max(0, closingBalance) : Math.max(0, closingBalance - paidAfterClose),
    entryIds: entryIds.reverse(),
  };
}

/**
 * Statements for a card, newest first: the open cycle (still running) and the
 * `count` cycles before it. Calculated from the ledger, so a late edit to an old
 * purchase is reflected in that statement.
 */
export function cardStatements(
  card: Pick<CreditCardDetails, "id" | "statement_day" | "due_day" | "due_days_after_statement">,
  entries: JournalEntry[],
  postings: Posting[],
  today: IsoDate,
  count = 6,
): CardStatement[] {
  const lines = cardLines(card.id, entries, postings);
  let close = lastStatementDate(card.statement_day, today);
  const out: CardStatement[] = [];
  // the open cycle
  out.push(statementFor(card, lines, addDaysIso(close, 1), nextStatementDate(card.statement_day, close), today));
  for (let i = 0; i < count; i++) {
    const prevClose = lastStatementDate(card.statement_day, addDaysIso(close, -1));
    out.push(statementFor(card, lines, addDaysIso(prevClose, 1), close, today));
    close = prevClose;
  }
  return out;
}

export interface CardSummary {
  outstanding: number;
  limit: number;
  available: number | null;
  /** outstanding / limit, null without a limit */
  utilization: number | null;
}

export function cardSummary(owed: number, limit: number): CardSummary {
  return {
    outstanding: owed,
    limit,
    available: limit > 0 ? limit - owed : null,
    utilization: limit > 0 ? Math.max(0, owed) / limit : null,
  };
}

/** Masked display of the last four digits: "•••• 1234". Full numbers are never stored. */
export function maskedNumber(last4: string | null | undefined): string | null {
  return last4 && /^\d{4}$/.test(last4) ? `•••• ${last4}` : null;
}
