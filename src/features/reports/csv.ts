import type { Report } from "@/domain/report-builder";
import { minorToDecimal, safeText } from "./cells";

function field(value: string): string {
  return /[",\r\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;
}

/**
 * The report as CSV (RFC 4180, UTF-8 with a byte order mark so Excel reads it
 * right). Each table is a block with its title; amounts are plain numbers in the
 * report currency, percentages are fractions.
 */
export function reportToCsv(report: Report, decimals: number): string {
  const lines: string[] = [];
  const row = (cells: string[]) => lines.push(cells.map(field).join(","));
  row([safeText(report.title)]);
  row([safeText(report.period), `Currency: ${report.currency}`]);
  lines.push("");
  for (const t of report.tables) {
    row([safeText(t.title)]);
    row(t.columns.map((c) => safeText(c.kind === "money" ? `${c.label} (${report.currency})` : c.label)));
    for (const r of [...t.rows, ...(t.totals ? [t.totals] : [])]) {
      row(t.columns.map((c) => {
        const v = r[c.key];
        if (v == null) return "";
        if (typeof v === "string") return safeText(v);
        if (c.kind === "money") return minorToDecimal(v, decimals);
        if (c.kind === "percent") return String(Math.round(v * 10000) / 10000);
        return String(v);
      }));
    }
    lines.push("");
  }
  return "﻿" + lines.join("\r\n");
}
