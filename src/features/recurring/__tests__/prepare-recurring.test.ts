import { describe, expect, it } from "vitest";
import { recurrenceEntryId } from "@/domain/ids";
import { accountClassOf, type Account, type AccountKind, type Category, type JournalEntry, type PostingInput, type RecurringRule } from "@/domain/types";
import { advanceRule, occurrenceWrite, planAutoRuns, preparePause, prepareRecord, prepareRuleSave, prepareSkip, ruleDue, ruleEntryFields, type RuleInput } from "../prepare-recurring";

const base = { user_id: "u", version: 1, created_at: "", updated_at: "", deleted_at: null, change_seq: 1 };
const account = (id: string, kind: AccountKind, extra: Partial<Account> = {}): Account => ({
  ...base, id, kind, class: accountClassOf(kind), name: id, institution_name: null, number_last4: null, currency: "PKR",
  color: null, icon: null, notes: null, opening_date: "2026-01-01", is_system: false, archived_at: null, sort_order: 1, ...extra,
});
const category = (id: string, kind: "income" | "expense"): Category => ({
  ...base, id, kind, name: id, parent_id: null, icon: null, color: null, is_system: false, system_key: null, archived_at: null, sort_order: 0,
});
const accounts = [account("bank", "bank"), account("cash", "cash")];
const categories = [category("rent", "expense"), category("salary", "income")];
const TODAY = "2026-11-29";

const input = (x: Partial<RuleInput> = {}): RuleInput => ({
  entry: { type: "expense", amount: 8_500_000, fromAccountId: "bank", categoryId: "rent" },
  name: "Rent", freq: "monthly", interval: 1, monthDay: 1, startDate: "2026-01-01", endDate: null, mode: "auto", ...x,
});

function saved(x: Partial<RuleInput> = {}, extra: Partial<RecurringRule> = {}): RecurringRule {
  const r = prepareRuleSave(input(x), null, { accounts, categories, entries: [] }, TODAY);
  if (!r.ok) throw new Error(JSON.stringify(r.errors));
  return { ...base, id: r.value.id, paused_at: null, ...(r.value.write!.data as object), ...extra } as RecurringRule;
}
type Entry = Pick<JournalEntry, "recurring_rule_id" | "recurrence_date">;
const entriesFrom = (writes: { entity: string; data?: Record<string, unknown> }[]): Entry[] =>
  writes.filter((w) => w.entity === "journal_entries").map((w) => ({ recurring_rule_id: w.data!.recurring_rule_id as string, recurrence_date: w.data!.recurrence_date as string }));

describe("prepareRuleSave", () => {
  it("builds the template like Quick Add and starts from the next date, without back-filling", () => {
    const r = prepareRuleSave(input(), null, { accounts, categories, entries: [] }, TODAY);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.value.firstDue).toBe("2026-12-01");
    const data = r.value.write!.data!;
    expect(data).toMatchObject({ description: "Rent", freq: "monthly", interval_count: 1, by_month_day: 1, mode: "auto", next_due_on: "2026-12-01" });
    const t = data.template as RecurringRule["template"];
    expect(t.type).toBe("expense");
    expect(t.postings.map((p) => [p.account_id ?? p.category_id, p.amount])).toEqual([["bank", -8_500_000], ["rent", 8_500_000]]);
  });

  it("checks the name, the schedule and the transaction", () => {
    const r = prepareRuleSave(input({ name: " ", interval: 0, endDate: "2025-01-01", entry: { type: "expense", amount: null } }), null, { accounts, categories, entries: [] }, TODAY);
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(Object.keys(r.errors).sort()).toEqual(["amount", "categoryId", "endDate", "fromAccountId", "interval", "name"]);
  });

  it("reads back into form fields", () => {
    expect(ruleEntryFields(saved())).toEqual({ type: "expense", amount: 8_500_000, fromAccountId: "bank", categoryId: "rent" });
  });

  it("an edit that keeps the schedule keeps the cursor; a new schedule starts from today", () => {
    const rule = saved({}, { next_due_on: "2026-11-01" });
    const amountOnly = prepareRuleSave(input({ entry: { type: "expense", amount: 9_000_000, fromAccountId: "bank", categoryId: "rent" } }), rule, { accounts, categories, entries: [] }, TODAY);
    expect(amountOnly.ok && Object.keys(amountOnly.value.write!.data!)).toEqual(["template"]);
    const moved = prepareRuleSave(input({ monthDay: 5 }), rule, { accounts, categories, entries: [] }, TODAY);
    expect(moved.ok && moved.value.write!.data).toMatchObject({ by_month_day: 5, next_due_on: "2026-12-05" });
    const same = prepareRuleSave(input(), rule, { accounts, categories, entries: [] }, TODAY);
    expect(same.ok && same.value.write).toBeNull();
  });
});

describe("automatic recording", () => {
  it("records every occurrence due up to today, once, with deterministic ids", () => {
    const rule = saved({ startDate: "2026-09-01" }, { next_due_on: "2026-09-01" });
    const ledger = { accounts, categories, entries: [] as Entry[] };
    const plan = planAutoRuns([rule], ledger, TODAY);
    expect(plan.recorded).toBe(3);
    const entries = plan.writes.filter((w) => w.entity === "journal_entries");
    expect(entries.map((w) => w.id)).toEqual(["2026-09-01", "2026-10-01", "2026-11-01"].map((d) => recurrenceEntryId(rule.id, d)));
    expect(entries[0].data).toMatchObject({ type: "expense", occurred_on: "2026-09-01", recurring_rule_id: rule.id, recurrence_date: "2026-09-01", status: "posted", description: "Rent" });
    const lines = entries[0].data!.postings as PostingInput[];
    expect(lines.reduce((s, p) => s + p.amount, 0)).toBe(0);
    expect(plan.writes.at(-1)).toEqual({ entity: "recurring_rules", id: rule.id, op: "upsert", data: { next_due_on: "2026-12-01" } });

    // running again, or on a second device, gives the same rows
    expect(planAutoRuns([rule], ledger, TODAY).writes).toEqual(plan.writes);
    // once the entries are in, nothing is left to do
    const after = { ...rule, next_due_on: "2026-12-01" };
    expect(planAutoRuns([after], { ...ledger, entries: entriesFrom(plan.writes) }, TODAY).writes).toEqual([]);
  });

  it("never records an occurrence that already has an entry, even a deleted one", () => {
    const rule = saved({ startDate: "2026-10-01" }, { next_due_on: "2026-10-01" });
    const plan = planAutoRuns([rule], { accounts, categories, entries: [{ recurring_rule_id: rule.id, recurrence_date: "2026-10-01" }] }, TODAY);
    expect(plan.writes.filter((w) => w.entity === "journal_entries").map((w) => w.data!.recurrence_date)).toEqual(["2026-11-01"]);
  });

  it("skips paused, deleted and reminder rules", () => {
    const due = { next_due_on: "2026-11-01" };
    const rules = [saved({}, { ...due, paused_at: "x" }), saved({}, { ...due, deleted_at: "x" }), saved({ mode: "remind" }, due)];
    expect(planAutoRuns(rules, { accounts, categories, entries: [] }, TODAY).writes).toEqual([]);
  });

  it("stops at an occurrence it cannot record, and says why", () => {
    const rule = saved({ startDate: "2026-10-01" }, { next_due_on: "2026-10-01" });
    const archived = [account("bank", "bank", { archived_at: "2026-10-15T12:00:00.000Z" }), accounts[1]];
    const plan = planAutoRuns([rule], { accounts: archived, categories, entries: [] }, TODAY);
    expect(plan.recorded).toBe(1);
    expect(plan.problems).toHaveLength(1);
    expect(plan.problems[0].name).toBe("Rent");
    expect(plan.writes.at(-1)!.data).toEqual({ next_due_on: "2026-11-01" });
  });

  it("catches up in steps after a long time away", () => {
    const rule = saved({ freq: "daily", startDate: "2026-01-01" }, { next_due_on: "2026-01-01" });
    expect(planAutoRuns([rule], { accounts, categories, entries: [] }, TODAY, 31).recorded).toBe(31);
  });
});

describe("remind me rules", () => {
  const rule = saved({ mode: "remind", startDate: "2026-09-01" }, { next_due_on: "2026-10-01" });

  it("waits on the earliest open occurrence and counts the late ones after it", () => {
    expect(ruleDue(rule, [], TODAY)).toEqual({ next: "2026-10-01", lateCount: 1 });
  });

  it("recording moves on to the next one", () => {
    const r = prepareRecord(rule, "2026-10-01", { accounts, categories, entries: [] });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.value.writes.map((w) => [w.entity, w.id])).toEqual([["journal_entries", recurrenceEntryId(rule.id, "2026-10-01")], ["recurring_rules", rule.id]]);
    expect(r.value.writes[1].data).toEqual({ next_due_on: "2026-11-01" });
  });

  it("skipping writes a void entry, so no device records it later", () => {
    const writes = prepareSkip(rule, "2026-10-01", []);
    expect(writes[0]).toMatchObject({ id: recurrenceEntryId(rule.id, "2026-10-01"), data: { status: "void", recurrence_date: "2026-10-01" } });
    expect(writes[1].data).toEqual({ next_due_on: "2026-11-01" });
  });

  it("an occurrence recorded from the form moves the cursor too", () => {
    expect(advanceRule(rule, [{ recurring_rule_id: rule.id, recurrence_date: "2026-10-01" }], [])?.data).toEqual({ next_due_on: "2026-11-01" });
    expect(advanceRule({ ...rule, next_due_on: "2026-11-01" }, [], [])).toBeNull();
  });

  it("resuming continues from today, without the occurrences missed while paused", () => {
    expect(preparePause({ ...rule, paused_at: "x" }, false, { accounts, categories, entries: [] }, TODAY).data).toEqual({ paused_at: null, next_due_on: "2026-12-01" });
  });

  it("a recorded occurrence's lines are its own", () => {
    const a = occurrenceWrite(rule, "2026-10-01").data!.postings as PostingInput[];
    const b = occurrenceWrite(rule, "2026-11-01").data!.postings as PostingInput[];
    expect(a.map((p) => p.id)).not.toEqual(b.map((p) => p.id));
    expect(occurrenceWrite(rule, "2026-10-01")).toEqual(occurrenceWrite(rule, "2026-10-01"));
  });
});
