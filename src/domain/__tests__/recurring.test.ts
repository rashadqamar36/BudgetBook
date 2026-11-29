import { describe, expect, it } from "vitest";
import { describeSchedule, dueOccurrences, firstDueFrom, firstOpenOccurrence, handledDates, occurrencesBetween, occurrencesFrom, ruleCursor } from "../recurring";
import type { RecurringRule } from "../types";

const rule = (x: Partial<RecurringRule> = {}): RecurringRule => ({
  id: "r1", user_id: "u", version: 1, created_at: "", updated_at: "", deleted_at: null, change_seq: 1,
  description: "Rent", template: { type: "expense", postings: [] }, freq: "monthly", interval_count: 1, by_month_day: 31,
  start_date: "2026-01-31", end_date: null, mode: "auto", next_due_on: null, paused_at: null, ...x,
});

describe("schedules", () => {
  it("monthly on the 31st falls on the last day of short months", () => {
    expect(occurrencesBetween(rule(), "2026-01-01", "2026-04-30")).toEqual(["2026-01-31", "2026-02-28", "2026-03-31", "2026-04-30"]);
  });

  it("daily, weekly, every two weeks and yearly", () => {
    expect(occurrencesFrom(rule({ freq: "daily", by_month_day: null, start_date: "2026-11-28" }), "2026-11-28", 3)).toEqual(["2026-11-28", "2026-11-29", "2026-11-30"]);
    expect(occurrencesFrom(rule({ freq: "weekly", by_month_day: null, start_date: "2026-11-06" }), "2026-11-10", 2)).toEqual(["2026-11-13", "2026-11-20"]);
    expect(occurrencesFrom(rule({ freq: "weekly", interval_count: 2, by_month_day: null, start_date: "2026-11-06" }), "2026-11-07", 2)).toEqual(["2026-11-20", "2026-12-04"]);
    expect(occurrencesFrom(rule({ freq: "yearly", by_month_day: null, start_date: "2024-02-29" }), "2025-01-01", 2)).toEqual(["2025-02-28", "2026-02-28"]);
  });

  it("stops at the end date", () => {
    expect(occurrencesFrom(rule({ end_date: "2026-03-15" }), "2026-01-01", 10)).toEqual(["2026-01-31", "2026-02-28"]);
    expect(firstOpenOccurrence(rule({ end_date: "2026-03-15" }), new Set(["2026-01-31", "2026-02-28"]), "2026-01-01")).toBeNull();
  });

  it("a monthly day before the start day begins the next month", () => {
    expect(occurrencesFrom(rule({ by_month_day: 5, start_date: "2026-11-20" }), "2026-01-01", 2)).toEqual(["2026-12-05", "2027-01-05"]);
  });

  it("reads like a person would say it", () => {
    expect(describeSchedule(rule({ by_month_day: 1 }))).toBe("Monthly on the 1st");
    expect(describeSchedule(rule())).toBe("Monthly on the 31st (or the last day)");
    expect(describeSchedule(rule({ freq: "weekly", interval_count: 2, start_date: "2026-11-27" }))).toBe("Every 2 weeks on Friday");
    expect(describeSchedule(rule({ freq: "daily" }))).toBe("Daily");
    expect(describeSchedule(rule({ freq: "yearly", start_date: "2026-03-05" }))).toBe("Yearly on 5 Mar");
  });
});

describe("open occurrences", () => {
  const entries = [
    { recurring_rule_id: "r1", recurrence_date: "2026-02-28" },
    { recurring_rule_id: "other", recurrence_date: "2026-03-31" },
  ];

  it("an occurrence with any entry, even a deleted or skipped one, is dealt with", () => {
    expect([...handledDates("r1", entries)]).toEqual(["2026-02-28"]);
    expect(dueOccurrences(rule(), handledDates("r1", entries), "2026-04-30")).toEqual(["2026-01-31", "2026-03-31", "2026-04-30"]);
  });

  it("starts at the cursor and respects the cap", () => {
    const r = rule({ next_due_on: "2026-03-31" });
    expect(ruleCursor(r)).toBe("2026-03-31");
    expect(dueOccurrences(r, new Set(), "2026-12-31", 2)).toEqual(["2026-03-31", "2026-04-30"]);
    expect(dueOccurrences(r, new Set(), "2026-03-30")).toEqual([]);
  });

  it("a new rule starts today or later, never in the past", () => {
    expect(firstDueFrom(rule({ by_month_day: 1, start_date: "2026-01-01" }), "2026-11-29")).toBe("2026-12-01");
    expect(firstDueFrom(rule({ by_month_day: 29, start_date: "2026-01-29" }), "2026-11-29")).toBe("2026-11-29");
    expect(firstDueFrom(rule({ start_date: "2027-01-31" }), "2026-11-29")).toBe("2027-01-31");
  });
});
