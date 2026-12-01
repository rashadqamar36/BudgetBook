/**
 * Validated writes for recurring transactions: saving a rule, recording, skipping,
 * pausing and deleting, and the plan of entries the app records by itself for
 * "record automatically" rules. Pure functions, unit tested.
 *
 * Duplicates cannot happen: an occurrence's entry id comes from (rule, date), the
 * database allows one entry per (rule, date), and the rule's cursor (next_due_on)
 * only moves forward past occurrences that have an entry.
 */
import type { LocalWrite } from "@/data/local/mutations";
import { newId, recurrenceEntryId, recurrencePostingId } from "@/domain/ids";
import { isIsoDate, type IsoDate } from "@/domain/periods";
import { validateEntry } from "@/domain/posting-rules";
import { dueOccurrences, firstDueFrom, firstOpenOccurrence, handledDates, isRuleActive, ruleCursor, type Schedule } from "@/domain/recurring";
import { readEntry, type EntryFields } from "@/domain/transactions";
import type { Account, Category, JournalEntry, Posting, RecurrenceFreq, RecurringRule, RecurringTemplate } from "@/domain/types";
import { prepareEntry, validationContext, type QuickEntryInput, type Result } from "@/features/quick-add/prepare";

export interface RuleInput {
  /** The transaction each occurrence records. Its date is ignored; the schedule sets it. */
  entry: Omit<QuickEntryInput, "date">;
  name: string;
  freq: RecurrenceFreq;
  interval: number;
  /** Monthly rules: the day of the month (1 to 31; short months use their last day) */
  monthDay?: number | null;
  startDate: IsoDate;
  endDate?: IsoDate | null;
  mode: "auto" | "remind";
}

export interface RecurringLedger {
  accounts: Account[];
  categories: Category[];
  entries: Pick<JournalEntry, "recurring_rule_id" | "recurrence_date">[];
}

export const MAX_INTERVAL: Readonly<Record<RecurrenceFreq, number>> = { daily: 365, weekly: 52, monthly: 24, yearly: 5 };

function schedule(input: RuleInput): Schedule {
  return {
    freq: input.freq,
    interval_count: input.interval,
    by_month_day: input.freq === "monthly" ? input.monthDay ?? Number(input.startDate.slice(8, 10)) : null,
    start_date: input.startDate,
    end_date: input.endDate || null,
  };
}

function sameSchedule(a: Schedule, b: Schedule): boolean {
  return a.freq === b.freq && a.interval_count === b.interval_count && (a.by_month_day ?? null) === (b.by_month_day ?? null) && a.start_date === b.start_date && (a.end_date ?? null) === (b.end_date ?? null);
}

/**
 * Create (existing = null) or edit a rule. The template is built and checked exactly
 * like a transaction typed in Quick Add. A new rule starts today or later: past
 * occurrences are not back-filled, since the person has usually entered those already.
 */
export function prepareRuleSave(input: RuleInput, existing: RecurringRule | null, ledger: RecurringLedger, today: IsoDate): Result<{ id: string; write: LocalWrite | null; firstDue: IsoDate | null }> {
  const errors: Record<string, string> = {};
  const name = input.name.trim();
  if (!name) errors.name = "Give it a name, for example Rent or Internet.";
  else if (name.length > 120) errors.name = "Keep the name under 120 characters.";
  if (!isIsoDate(input.startDate)) errors.startDate = "Choose the first date.";
  if (input.endDate && !isIsoDate(input.endDate)) errors.endDate = "Choose a valid end date.";
  else if (input.endDate && isIsoDate(input.startDate) && input.endDate < input.startDate) errors.endDate = "The end date must be after the first date.";
  if (!Number.isInteger(input.interval) || input.interval < 1 || input.interval > MAX_INTERVAL[input.freq]) {
    errors.interval = `Choose every 1 to ${MAX_INTERVAL[input.freq]}.`;
  }
  if (input.freq === "monthly" && input.monthDay != null && (!Number.isInteger(input.monthDay) || input.monthDay < 1 || input.monthDay > 31)) {
    errors.monthDay = "Choose a day from 1 to 31.";
  }

  const built = prepareEntry({ ...input.entry, description: name, date: isIsoDate(input.startDate) ? input.startDate : today }, ledger.accounts, ledger.categories);
  if (!built.ok) {
    // a rule may start before an account was opened or after it was archived: check it for today too
    Object.assign(errors, built.errors);
  }
  if (Object.keys(errors).length || !built.ok) return { ok: false, errors };

  const data = built.value.write!.data!;
  const template: RecurringTemplate = {
    type: input.entry.type,
    description: name,
    payee_or_source: (data.payee_or_source as string | null) ?? null,
    payment_method: (data.payment_method as string | null) ?? null,
    reference: (data.reference as string | null) ?? null,
    postings: (data.postings as RecurringTemplate["postings"]).map((p, i) => ({ ...p, id: `line-${i}` })),
  };
  const sched = schedule(input);
  const id = existing?.id ?? newId();
  const handled = handledDates(id, ledger.entries);

  let nextDue: IsoDate | null;
  if (!existing) nextDue = firstDueFrom(sched, today);
  else if (sameSchedule(sched, existing)) nextDue = existing.next_due_on;
  else {
    // a new schedule starts from today, keeping anything already recorded
    const from = firstDueFrom(sched, today);
    nextDue = from ? firstOpenOccurrence(sched, handled, from) : null;
  }

  const fields: Record<string, unknown> = {
    description: name,
    template,
    freq: sched.freq,
    interval_count: sched.interval_count,
    by_month_day: sched.by_month_day,
    start_date: sched.start_date,
    end_date: sched.end_date,
    mode: input.mode,
    next_due_on: nextDue,
  };
  if (!existing) {
    return { ok: true, value: { id, firstDue: nextDue, write: { entity: "recurring_rules", id, op: "upsert", data: { ...fields, paused_at: null } } } };
  }
  const current = existing as unknown as Record<string, unknown>;
  const changed = Object.fromEntries(Object.entries(fields).filter(([k, v]) => JSON.stringify(current[k] ?? null) !== JSON.stringify(v ?? null)));
  return { ok: true, value: { id, firstDue: nextDue, write: Object.keys(changed).length ? { entity: "recurring_rules", id, op: "upsert", data: changed } : null } };
}

/** A rule's transaction as form fields (amount, accounts, category), for editing the rule or recording an occurrence. */
export function ruleEntryFields(rule: Pick<RecurringRule, "template">): EntryFields | null {
  const postings = (rule.template?.postings ?? []) as Posting[];
  return readEntry({ type: rule.template.type }, postings);
}

/** The entry for one occurrence, recorded as the rule says (or skipped: status void). */
export function occurrenceWrite(rule: RecurringRule, date: IsoDate, status: "posted" | "void" = "posted"): LocalWrite {
  const id = recurrenceEntryId(rule.id, date);
  const t = rule.template;
  return {
    entity: "journal_entries",
    id,
    op: "upsert",
    data: {
      type: t.type,
      occurred_on: date,
      description: rule.description || t.description || null,
      payee_or_source: t.payee_or_source ?? null,
      payment_method: t.payment_method ?? null,
      reference: t.reference ?? null,
      notes: null,
      status,
      recurring_rule_id: rule.id,
      recurrence_date: date,
      postings: t.postings.map((p, i) => ({
        id: recurrencePostingId(id, i),
        account_id: p.account_id ?? null,
        category_id: p.category_id ?? null,
        amount: p.amount,
        currency: p.currency,
        memo: p.memo ?? null,
      })),
    },
  };
}

/** Move the rule's cursor past `dates` (which now have entries). Null when it does not move. */
export function advanceRule(rule: RecurringRule, entries: RecurringLedger["entries"], dates: IsoDate[]): LocalWrite | null {
  const handled = handledDates(rule.id, entries);
  for (const d of dates) handled.add(d);
  const next = firstOpenOccurrence(rule, handled, ruleCursor(rule));
  if (next === (rule.next_due_on ?? null)) return null;
  return { entity: "recurring_rules", id: rule.id, op: "upsert", data: { next_due_on: next } };
}

/** The occurrence a "remind me" rule is waiting on now, and how many more are late after it. */
export function ruleDue(rule: RecurringRule, entries: RecurringLedger["entries"], today: IsoDate): { next: IsoDate | null; lateCount: number } {
  const handled = handledDates(rule.id, entries);
  const next = firstOpenOccurrence(rule, handled, ruleCursor(rule));
  const late = dueOccurrences(rule, handled, today, 100);
  return { next, lateCount: Math.max(0, late.length - 1) };
}

/**
 * Skip one occurrence: a void entry marks it dealt with (so no device records it
 * later), and the cursor moves on. Void entries never count anywhere.
 */
export function prepareSkip(rule: RecurringRule, date: IsoDate, entries: RecurringLedger["entries"]): LocalWrite[] {
  const writes = [occurrenceWrite(rule, date, "void")];
  const advance = advanceRule(rule, entries, [date]);
  if (advance) writes.push(advance);
  return writes;
}

/** Record one occurrence as the rule says. */
export function prepareRecord(rule: RecurringRule, date: IsoDate, ledger: RecurringLedger): Result<{ writes: LocalWrite[] }> {
  const write = occurrenceWrite(rule, date);
  const problems = validateEntry({ type: rule.template.type, occurred_on: date }, write.data!.postings as Posting[], validationContext(ledger.accounts, ledger.categories));
  if (problems.length) return { ok: false, errors: { form: `${problems.join(" ")} Edit the recurring transaction first.` } };
  const writes = [write];
  const advance = advanceRule(rule, ledger.entries, [date]);
  if (advance) writes.push(advance);
  return { ok: true, value: { writes } };
}

export function preparePause(rule: RecurringRule, paused: boolean, ledger: RecurringLedger, today: IsoDate): LocalWrite {
  if (paused) return { entity: "recurring_rules", id: rule.id, op: "upsert", data: { paused_at: new Date().toISOString() } };
  // resuming does not record what fell due while paused: it continues from today
  const from = firstDueFrom(rule, today);
  const next = from ? firstOpenOccurrence(rule, handledDates(rule.id, ledger.entries), from) : null;
  return { entity: "recurring_rules", id: rule.id, op: "upsert", data: { paused_at: null, next_due_on: next } };
}

/** Deleting a rule keeps every transaction it recorded. */
export function prepareRuleDelete(rule: RecurringRule): LocalWrite {
  return { entity: "recurring_rules", id: rule.id, op: "delete" };
}

export interface AutoRunPlan {
  writes: LocalWrite[];
  recorded: number;
  /** Rules that could not record (an archived account, say), with the reason */
  problems: { ruleId: string; name: string; message: string }[];
}

/** At most this many occurrences per rule in one run, so a long-closed app catches up in steps. */
export const AUTO_RUN_CAP = 31;

/**
 * Everything "record automatically" rules owe up to today. Running the plan twice,
 * or on two devices, writes the same rows: ids are deterministic and the cursor
 * only moves past dates that now have entries.
 */
export function planAutoRuns(rules: RecurringRule[], ledger: RecurringLedger, today: IsoDate, cap = AUTO_RUN_CAP): AutoRunPlan {
  const plan: AutoRunPlan = { writes: [], recorded: 0, problems: [] };
  const ctx = validationContext(ledger.accounts, ledger.categories);
  for (const rule of rules) {
    if (!isRuleActive(rule) || rule.mode !== "auto" || !rule.template?.postings?.length) continue;
    const handled = handledDates(rule.id, ledger.entries);
    const due = dueOccurrences(rule, handled, today, cap);
    const done: IsoDate[] = [];
    for (const date of due) {
      const write = occurrenceWrite(rule, date);
      const problems = validateEntry({ type: rule.template.type, occurred_on: date }, write.data!.postings as Posting[], ctx);
      if (problems.length) {
        plan.problems.push({ ruleId: rule.id, name: rule.description ?? "Recurring transaction", message: problems.join(" ") });
        break; // later occurrences wait until this one can be recorded
      }
      plan.writes.push(write);
      done.push(date);
    }
    plan.recorded += done.length;
    // move the cursor past what is recorded now; it stops at an occurrence that could not be
    const advance = advanceRule(rule, ledger.entries, done);
    if (advance) plan.writes.push(advance);
  }
  return plan;
}
