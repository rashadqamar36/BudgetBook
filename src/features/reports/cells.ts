/**
 * How report cells are written out. Screens and PDFs show formatted text
 * ("Rs. 12,500.00", "25.0%"); spreadsheets and CSV get plain numbers so they can
 * be added up (12500.00, 0.25).
 */
import { formatMoney, type MoneyFormat } from "@/domain/money";
import { formatDay } from "@/domain/periods";
import type { Cell, ColumnKind } from "@/domain/report-builder";

export function displayCell(value: Cell, kind: ColumnKind, format: MoneyFormat): string {
  if (value == null || value === "") return kind === "text" ? "" : "–";
  if (typeof value === "string") return kind === "date" && /^\d{4}-\d{2}-\d{2}$/.test(value) ? formatDay(value, "long") : value;
  switch (kind) {
    case "money":
      return formatMoney(value, format);
    case "percent":
      return `${(value * 100).toFixed(1)}%`;
    case "number":
      return value.toLocaleString("en-US");
    default:
      return String(value);
  }
}

/** Minor units as an exact decimal string: 1234567 -> "12345.67". */
export function minorToDecimal(minor: number, decimals: number): string {
  const negative = minor < 0;
  const abs = String(Math.abs(Math.trunc(minor))).padStart(decimals + 1, "0");
  const out = decimals > 0 ? `${abs.slice(0, -decimals)}.${abs.slice(-decimals)}` : abs;
  return negative ? `-${out}` : out;
}

/** A plain value for files: numbers stay numbers, money in major units. */
export function rawCell(value: Cell, kind: ColumnKind, decimals: number): string | number | null {
  if (value == null || value === "") return null;
  if (typeof value === "string") return value;
  if (kind === "money") return Number(minorToDecimal(value, decimals));
  if (kind === "percent") return Math.round(value * 10000) / 10000;
  return value;
}

/**
 * Text a spreadsheet could run as a formula (=, +, -, @ at the start) is written
 * with a leading apostrophe, so an opened file never executes anything.
 */
export function safeText(text: string): string {
  return /^[=+\-@\t\r]/.test(text) ? `'${text}` : text;
}

/** A file name from the report title and period: "budgetbook-monthly-summary-november-2026". */
export function exportName(title: string, period: string): string {
  const slug = `${title} ${period}`.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  return `budgetbook-${slug}`.slice(0, 100);
}
