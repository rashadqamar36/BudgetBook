/**
 * Recurring transactions: when a rule falls due, which occurrences are still open,
 * and how a schedule reads. Pure functions over the ledger, unit tested.
 *
 * A rule keeps a cursor, next_due_on: the earliest occurrence not yet dealt with.
 * An occurrence is dealt with once an entry exists for (rule, date), whatever its
 * state (recorded, skipped, or later deleted), or once the cursor has moved past it.
 * Generated entries take a deterministic id, so the same occurrence written on two
 * devices is one row (see the uq_recurring_occurrence index and _apply_mutation).
 */
import { addDaysIso, formatDay, monthKey, shiftMonth, type IsoDate } from "./periods";
import type { JournalEntry, RecurrenceFreq, RecurringRule } from "./types";

export type Schedule = Pick<RecurringRule, "freq" | "interval_count" | "by_month_day" | "start_date" | "end_date">;

export const FREQ_LABELS: Readonly<Record<RecurrenceFreq, { one: string; many: string; adverb: string }>> = {
  daily: { one: "day", many: "days", adverb: "Daily" },
  weekly: { one: "week", many: "weeks", adverb: "Weekly" },
  monthly: { one: "month", many: "months", adverb: "Monthly" },
  yearly: { one: "year", many: "years", adverb: "Yearly" },
};

/** A schedule never produces more than this many occurrences (27 years of days). */
const MAX_STEPS = 10_000;

function daysInMonth(key: string): number {
  const [y, m] = key.split("-").map(Number);
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}

function dayIn(key: string, day: number): IsoDate {
  return `${key}-${String(Math.min(day, daysInMonth(key))).padStart(2, "0")}`;
}

/** The n-th date of a schedule, counting from 0, before the start-date and end-date checks. */
function stepDate(rule: Schedule, n: number): IsoDate {
  const step = Math.max(1, rule.interval_count || 1);
  const start = rule.start_date;
  switch (rule.freq) {
    case "daily":
      return addDaysIso(start, n * step);
    case "weekly":
      return addDaysIso(start, n * step * 7);
    case "monthly":
      return dayIn(shiftMonth(monthKey(start), n * step), rule.by_month_day ?? Number(start.slice(8, 10)));
    case "yearly":
      return dayIn(shiftMonth(monthKey(start), n * step * 12), Number(start.slice(8, 10)));
  }
}

/** Occurrence dates on or after `from`, in order, until the rule ends or `limit` are found. */
export function occurrencesFrom(rule: Schedule, from: IsoDate, limit: number, until?: IsoDate): IsoDate[] {
  const out: IsoDate[] = [];
  const last = rule.end_date && (!until || rule.end_date < until) ? rule.end_date : until;
  for (let n = 0; n < MAX_STEPS && out.length < limit; n++) {
    const date = stepDate(rule, n);
    if (last && date > last) break;
    if (date >= from && date >= rule.start_date) out.push(date);
  }
  return out;
}

/** Occurrence dates between two dates, inclusive. */
export function occurrencesBetween(rule: Schedule, from: IsoDate, to: IsoDate): IsoDate[] {
  return occurrencesFrom(rule, from, MAX_STEPS, to);
}

/** Dates of a rule's occurrences that already have an entry (recorded, skipped or deleted). */
export function handledDates(ruleId: string, entries: Pick<JournalEntry, "recurring_rule_id" | "recurrence_date">[]): Set<IsoDate> {
  const out = new Set<IsoDate>();
  for (const e of entries) if (e.recurring_rule_id === ruleId && e.recurrence_date) out.add(e.recurrence_date);
  return out;
}

/** Where the rule's open occurrences start. */
export function ruleCursor(rule: Pick<RecurringRule, "next_due_on" | "start_date">): IsoDate {
  return rule.next_due_on && rule.next_due_on > rule.start_date ? rule.next_due_on : rule.start_date;
}

/** The first occurrence on or after `from` that has no entry yet; null once the rule has ended. */
export function firstOpenOccurrence(rule: Schedule, handled: Set<IsoDate>, from: IsoDate): IsoDate | null {
  for (let n = 0; n < MAX_STEPS; n++) {
    const date = stepDate(rule, n);
    if (rule.end_date && date > rule.end_date) return null;
    if (date >= from && date >= rule.start_date && !handled.has(date)) return date;
  }
  return null;
}

/** Open occurrences from the cursor up to and including `today` (at most `cap`). */
export function dueOccurrences(rule: RecurringRule, handled: Set<IsoDate>, today: IsoDate, cap = 60): IsoDate[] {
  return occurrencesFrom(rule, ruleCursor(rule), cap + handled.size, today).filter((d) => !handled.has(d)).slice(0, cap);
}

/** The first occurrence of a new or rescheduled rule: today or later, never back-filled. */
export function firstDueFrom(rule: Schedule, today: IsoDate): IsoDate | null {
  return occurrencesFrom(rule, today > rule.start_date ? today : rule.start_date, 1)[0] ?? null;
}

export function isRuleActive(rule: Pick<RecurringRule, "deleted_at" | "paused_at">): boolean {
  return !rule.deleted_at && !rule.paused_at;
}

function ordinal(n: number): string {
  const s = n % 100 >= 11 && n % 100 <= 13 ? "th" : ({ 1: "st", 2: "nd", 3: "rd" } as Record<number, string>)[n % 10] ?? "th";
  return `${n}${s}`;
}

const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

/** "Monthly on the 11th", "Every 2 weeks on Friday", "Yearly on 5 Mar". */
export function describeSchedule(rule: Schedule): string {
  const step = Math.max(1, rule.interval_count || 1);
  const label = FREQ_LABELS[rule.freq];
  const every = step === 1 ? label.adverb : `Every ${step} ${label.many}`;
  switch (rule.freq) {
    case "daily":
      return every;
    case "weekly":
      return `${every} on ${WEEKDAYS[new Date(`${rule.start_date}T00:00:00Z`).getUTCDay()]}`;
    case "monthly": {
      const day = rule.by_month_day ?? Number(rule.start_date.slice(8, 10));
      return `${every} on the ${day >= 29 ? `${ordinal(day)} (or the last day)` : ordinal(day)}`;
    }
    case "yearly":
      return `${every} on ${formatDay(rule.start_date).replace(/,? \d{4}$/, "")}`;
  }
}
