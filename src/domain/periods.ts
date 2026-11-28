/**
 * Date periods for reports. Dates are plain calendar days, "YYYY-MM-DD", in the
 * person's own time zone, so they compare correctly as strings and never shift
 * by a day when the device changes time zone.
 */
import { TZDate } from "@date-fns/tz";
import {
  addDays,
  addMonths,
  differenceInCalendarDays,
  endOfMonth,
  format,
  parseISO,
  startOfMonth,
} from "date-fns";

export type IsoDate = string;

export type Period =
  | { kind: "month"; year: number; month: number } // month is 1..12
  | { kind: "year"; year: number }
  | { kind: "custom"; from: IsoDate; to: IsoDate };

export interface ResolvedPeriod {
  from: IsoDate;
  to: IsoDate;
  label: string;
  days: number;
}

const ISO = /^\d{4}-\d{2}-\d{2}$/;

export function isIsoDate(value: string): boolean {
  if (!ISO.test(value)) return false;
  const d = parseISO(value);
  return !Number.isNaN(d.getTime()) && format(d, "yyyy-MM-dd") === value;
}

export function toIso(date: Date): IsoDate {
  return format(date, "yyyy-MM-dd");
}

/** Today's calendar date in a time zone (default: the device's). */
export function todayIn(timeZone?: string | null, now: Date = new Date()): IsoDate {
  if (!timeZone) return toIso(now);
  try {
    return format(new TZDate(now, timeZone), "yyyy-MM-dd");
  } catch {
    return toIso(now);
  }
}

export function addDaysIso(date: IsoDate, days: number): IsoDate {
  return toIso(addDays(parseISO(date), days));
}

export function daysBetween(from: IsoDate, to: IsoDate): number {
  return differenceInCalendarDays(parseISO(to), parseISO(from));
}

/** "2026-11" for a date. */
export function monthKey(date: IsoDate): string {
  return date.slice(0, 7);
}

export function monthStart(key: string): IsoDate {
  return `${key}-01`;
}

export function monthEnd(key: string): IsoDate {
  return toIso(endOfMonth(parseISO(`${key}-01`)));
}

export function shiftMonth(key: string, by: number): string {
  return format(addMonths(parseISO(`${key}-01`), by), "yyyy-MM");
}

/** Every month key from the month of `from` to the month of `to`, inclusive. */
export function monthsBetween(from: IsoDate, to: IsoDate): string[] {
  const out: string[] = [];
  let key = monthKey(from);
  const last = monthKey(to);
  while (key <= last && out.length < 1200) {
    out.push(key);
    key = shiftMonth(key, 1);
  }
  return out;
}

export function monthLabel(key: string, style: "short" | "long" = "short"): string {
  return format(parseISO(`${key}-01`), style === "short" ? "MMM" : "MMMM yyyy");
}

export function formatDay(date: IsoDate, style: "short" | "long" = "short"): string {
  return format(parseISO(date), style === "short" ? "d MMM" : "d MMMM yyyy");
}

export function resolvePeriod(period: Period): ResolvedPeriod {
  let from: IsoDate;
  let to: IsoDate;
  let label: string;
  switch (period.kind) {
    case "month": {
      const d = new Date(period.year, period.month - 1, 1);
      from = toIso(startOfMonth(d));
      to = toIso(endOfMonth(d));
      label = format(d, "MMMM yyyy");
      break;
    }
    case "year":
      from = `${period.year}-01-01`;
      to = `${period.year}-12-31`;
      label = String(period.year);
      break;
    case "custom": {
      if (!isIsoDate(period.from) || !isIsoDate(period.to)) throw new RangeError("Dates are not valid.");
      [from, to] = period.from <= period.to ? [period.from, period.to] : [period.to, period.from];
      const sameYear = from.slice(0, 4) === to.slice(0, 4);
      label = `${format(parseISO(from), sameYear ? "d MMM" : "d MMM yyyy")} to ${formatDay(to, "long")}`;
      break;
    }
  }
  return { from, to, label, days: daysBetween(from, to) + 1 };
}

/** The period of the same length just before this one (for comparisons). */
export function previousPeriod(period: Period): Period {
  switch (period.kind) {
    case "month": {
      const key = shiftMonth(`${period.year}-${String(period.month).padStart(2, "0")}`, -1);
      return { kind: "month", year: Number(key.slice(0, 4)), month: Number(key.slice(5, 7)) };
    }
    case "year":
      return { kind: "year", year: period.year - 1 };
    case "custom": {
      const r = resolvePeriod(period);
      return { kind: "custom", from: addDaysIso(r.from, -r.days), to: addDaysIso(r.from, -1) };
    }
  }
}

export function currentMonth(today: IsoDate): Period {
  return { kind: "month", year: Number(today.slice(0, 4)), month: Number(today.slice(5, 7)) };
}
