/**
 * Reading a bank or card statement saved as CSV. Everything happens on the device:
 * the file is never uploaded. Pure functions, so every rule here is unit tested.
 *
 * Amounts are read straight into minor units without floating point, and signed
 * the way the statement's account sees them: money in is positive, money out is
 * negative. Rows that cannot be read are kept, with the reason, so the person
 * sees exactly what was left out.
 */
import { parseAmount } from "@/domain/money";

export const MAX_FILE_BYTES = 2_000_000;
export const MAX_ROWS = 5_000;

export class ImportError extends Error {}

// ---------------------------------------------------------------------------
// CSV text -> cells
// ---------------------------------------------------------------------------

function detectDelimiter(text: string): string {
  const firstLine = text.slice(0, text.search(/\r?\n/) === -1 ? undefined : text.search(/\r?\n/));
  let best = ",";
  let bestCount = 0;
  for (const d of [",", ";", "\t", "|"]) {
    let count = 0;
    let quoted = false;
    for (const ch of firstLine) {
      if (ch === '"') quoted = !quoted;
      else if (ch === d && !quoted) count++;
    }
    if (count > bestCount) {
      best = d;
      bestCount = count;
    }
  }
  return best;
}

/**
 * RFC 4180 CSV: quoted cells, doubled quotes, line breaks inside quotes, CRLF or LF,
 * a byte-order mark, and comma, semicolon, tab or pipe as the separator. Empty
 * lines are dropped.
 */
export function parseCsv(input: string): string[][] {
  const text = input.replace(/^﻿/, "");
  if (!text.trim()) throw new ImportError("This file is empty.");
  const d = detectDelimiter(text);
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          cell += '"';
          i++;
        } else quoted = false;
      } else cell += ch;
    } else if (ch === '"' && cell.trim() === "") {
      cell = "";
      quoted = true;
    } else if (ch === d) {
      row.push(cell);
      cell = "";
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && text[i + 1] === "\n") i++;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = "";
    } else cell += ch;
  }
  if (quoted) throw new ImportError("This file has a quote that is never closed, so it cannot be read.");
  row.push(cell);
  rows.push(row);
  const kept = rows.filter((r) => r.some((c) => c.trim() !== ""));
  if (kept.length > MAX_ROWS + 1) throw new ImportError(`This file has more than ${MAX_ROWS.toLocaleString("en")} rows. Split it into smaller files.`);
  return kept;
}

// ---------------------------------------------------------------------------
// Dates
// ---------------------------------------------------------------------------

export type DateFormat = "dmy" | "mdy" | "ymd";
export const DATE_FORMATS: Record<DateFormat, string> = {
  dmy: "Day / month / year (31/12/2026)",
  mdy: "Month / day / year (12/31/2026)",
  ymd: "Year-month-day (2026-12-31)",
};

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];

function isoOf(y: number, m: number, d: number): string | null {
  if (y < 1970 || y > 2200 || m < 1 || m > 12 || d < 1 || d > 31) return null;
  const date = new Date(Date.UTC(y, m - 1, d));
  if (date.getUTCMonth() !== m - 1 || date.getUTCDate() !== d) return null;
  return `${String(y).padStart(4, "0")}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}

const year = (s: string) => (s.length <= 2 ? 2000 + Number(s) : Number(s));

/**
 * A statement date as YYYY-MM-DD, or null. Month names ("05-Nov-2026", "Nov 5, 2026")
 * are read whatever the format; a time after the date is ignored.
 */
export function parseDate(raw: string, format: DateFormat): string | null {
  const value = raw.trim().replace(/[T\s]+\d{1,2}:\d{2}.*$/, "").replace(/,/g, " ").trim();
  if (!value) return null;
  const parts = value.split(/[-/.\s]+/).filter(Boolean);
  if (parts.length !== 3) return null;
  const monthAt = parts.findIndex((p) => /^[a-z]+$/i.test(p));
  if (monthAt >= 0) {
    const m = MONTHS.indexOf(parts[monthAt].slice(0, 3).toLowerCase()) + 1;
    const rest = parts.filter((_, i) => i !== monthAt);
    if (!m || !rest.every((p) => /^\d{1,4}$/.test(p))) return null;
    const [a, b] = rest;
    // "2026 Nov 05" puts the year first; otherwise the year is last
    return a.length === 4 ? isoOf(Number(a), m, Number(b)) : isoOf(year(b), m, Number(a));
  }
  if (!parts.every((p) => /^\d{1,4}$/.test(p))) return null;
  const [a, b, c] = parts;
  if (a.length === 4) return isoOf(Number(a), Number(b), Number(c));
  if (format === "ymd") return null;
  if (c.length !== 4 && c.length !== 2) return null;
  return format === "dmy" ? isoOf(year(c), Number(b), Number(a)) : isoOf(year(c), Number(a), Number(b));
}

/** The format that reads every date in the column; day-first when both would. */
export function detectDateFormat(values: string[]): DateFormat {
  const filled = values.filter((v) => v.trim());
  let best: DateFormat = "dmy";
  let bestCount = -1;
  for (const f of ["dmy", "mdy", "ymd"] as DateFormat[]) {
    const count = filled.filter((v) => parseDate(v, f)).length;
    if (count > bestCount) {
      best = f;
      bestCount = count;
    }
  }
  return best;
}

// ---------------------------------------------------------------------------
// Amounts
// ---------------------------------------------------------------------------

/**
 * A signed amount in minor units: "-1,250.00", "(1,250.00)", "1,250.00 DR" and
 * "1250-" are negative; "CR" is positive. Returns null for an empty cell and
 * "invalid" for anything that is not a plain amount.
 */
export function parseSignedAmount(raw: string, decimals = 2): number | null | "invalid" {
  let s = raw.trim().replace(/\s+/g, " ");
  if (!s) return null;
  let negative = false;
  const flag = /\s*\b(dr|cr)\.?$/i.exec(s);
  if (flag) {
    negative = flag[1].toLowerCase() === "dr";
    s = s.slice(0, flag.index).trim();
  }
  if (/^\(.*\)$/.test(s)) {
    negative = !negative;
    s = s.slice(1, -1).trim();
  }
  s = s.replace(/^(rs\.?|pkr)\s*/i, "").trim();
  if (s.startsWith("-") || s.endsWith("-")) {
    negative = !negative;
    s = s.replace(/^-|-$/g, "").trim();
  } else if (s.startsWith("+")) s = s.slice(1).trim();
  s = s.replace(/^(rs\.?|pkr)\s*/i, "").trim();
  const value = parseAmount(s, decimals);
  if (value == null) return "invalid";
  return negative && value !== 0 ? -value : value;
}

// ---------------------------------------------------------------------------
// Column mapping
// ---------------------------------------------------------------------------

export interface ColumnMapping {
  hasHeader: boolean;
  date: number | null;
  description: number | null;
  /** One signed amount column... */
  amount: number | null;
  /** ...or separate money out / money in columns */
  debit: number | null;
  credit: number | null;
  reference: number | null;
  dateFormat: DateFormat;
  /** For one amount column: which sign means money out */
  outIs: "negative" | "positive";
}

export function headersOf(rows: string[][], hasHeader: boolean): string[] {
  const width = Math.max(0, ...rows.map((r) => r.length));
  return Array.from({ length: width }, (_, i) => (hasHeader ? rows[0]?.[i]?.trim() : "") || `Column ${i + 1}`);
}

function looksLikeData(cell: string): boolean {
  const v = cell.trim();
  if (!v) return false;
  return parseDate(v, "dmy") != null || parseDate(v, "ymd") != null || typeof parseSignedAmount(v) === "number";
}

/** A first guess at the mapping from the headings (English and common bank wording). */
export function guessMapping(rows: string[][]): ColumnMapping {
  const hasHeader = rows.length > 0 && !rows[0].some(looksLikeData);
  const headers = headersOf(rows, hasHeader).map((h) => h.toLowerCase());
  const taken = new Set<number>();
  const find = (...patterns: RegExp[]): number | null => {
    for (const re of patterns) {
      const i = headers.findIndex((h, idx) => !taken.has(idx) && re.test(h));
      if (i >= 0) {
        taken.add(i);
        return i;
      }
    }
    return null;
  };
  const date = find(/^(transaction |txn |trans\.? |posting |booking )?date$/, /date/);
  const debit = find(/debit|withdraw|paid out|money out|^dr$|^out$/);
  const credit = find(/credit|deposit|paid in|money in|^cr$|^in$/);
  const split = debit != null && credit != null;
  const amount = split ? null : find(/amount|^amt|value/);
  const reference = find(/ref|cheque|chq|instrument|transaction id|txn id/);
  const description = find(/description|narration|details|particulars|memo|remarks|payee|merchant|transaction|title|name/);
  const body = hasHeader ? rows.slice(1) : rows;
  return {
    hasHeader,
    date,
    description,
    amount,
    debit: split ? debit : null,
    credit: split ? credit : null,
    reference,
    dateFormat: date == null ? "dmy" : detectDateFormat(body.map((r) => r[date] ?? "")),
    outIs: "negative",
  };
}

/** What is still missing before rows can be read, for the person. */
export function mappingProblem(m: ColumnMapping): string | null {
  if (m.date == null) return "Choose the column with the date.";
  if (m.amount == null && (m.debit == null || m.credit == null)) return "Choose the amount column, or both the money out and money in columns.";
  return null;
}

// ---------------------------------------------------------------------------
// Rows
// ---------------------------------------------------------------------------

export interface StatementRow {
  /** Line number in the file, for the person (1 = first line) */
  line: number;
  date: string | null;
  description: string;
  reference: string | null;
  /** Minor units; money in positive, money out negative */
  amount: number | null;
  problem: string | null;
}

/** Control characters out, whitespace collapsed, cut to the column's limit. */
function text(raw: string | undefined, max: number): string {
  return (raw ?? "").replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, max);
}

export function readRows(rows: string[][], m: ColumnMapping, decimals = 2): StatementRow[] {
  if (mappingProblem(m)) return [];
  const start = m.hasHeader ? 1 : 0;
  return rows.slice(start).map((cells, i) => {
    const line = i + start + 1;
    const description = m.description == null ? "" : text(cells[m.description], 200);
    const reference = m.reference == null ? null : text(cells[m.reference], 120) || null;
    const base = { line, description, reference };
    const date = parseDate(cells[m.date!] ?? "", m.dateFormat);

    let amount: number | null = null;
    let problem: string | null = null;
    if (m.amount != null) {
      const v = parseSignedAmount(cells[m.amount] ?? "", decimals);
      if (v === "invalid") problem = `"${text(cells[m.amount], 30)}" is not an amount.`;
      else if (v != null) amount = m.outIs === "positive" ? -v : v;
    } else {
      const out = parseSignedAmount(cells[m.debit!] ?? "", decimals);
      const into = parseSignedAmount(cells[m.credit!] ?? "", decimals);
      if (out === "invalid" || into === "invalid") problem = "The amount is not a number.";
      else if (out && into) problem = "Both money out and money in are filled.";
      else if (out) amount = -Math.abs(out);
      else if (into) amount = Math.abs(into);
    }
    if (!problem && !date && !amount) problem = "Not a transaction: no date and no amount.";
    if (!problem && !date) problem = (cells[m.date!] ?? "").trim() ? `"${text(cells[m.date!], 30)}" is not a date in this format.` : "No date.";
    if (!problem && !amount) problem = "No amount.";
    return { ...base, date, amount: problem ? null : amount, problem };
  });
}

// ---------------------------------------------------------------------------
// Duplicates
// ---------------------------------------------------------------------------

export function normalizeDescription(s: string): string {
  return s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
}

/**
 * A fingerprint of one statement row for one account. The same row in the same
 * account always gets the same fingerprint, so importing a statement twice (on any
 * device) is caught; the server also refuses a second copy. Identical rows in one
 * file (two coffees on one day) are told apart by how many came before.
 */
export async function importHashes(accountId: string, rows: StatementRow[]): Promise<Map<number, string>> {
  const seen = new Map<string, number>();
  const out = new Map<number, string>();
  for (const r of rows) {
    if (r.problem || !r.date || r.amount == null) continue;
    const key = `${accountId}|${r.date}|${r.amount}|${normalizeDescription(r.description)}`;
    const n = seen.get(key) ?? 0;
    seen.set(key, n + 1);
    const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`v1|${key}|${n}`));
    out.set(r.line, [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join(""));
  }
  return out;
}
