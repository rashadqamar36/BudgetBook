/**
 * A small, dependency-light Excel (.xlsx) writer: the Office Open XML parts zipped
 * with fflate. Money and percentages are real numbers with number formats, so the
 * person can add up and chart them in Excel or Numbers. Nothing here can carry a
 * formula: every text cell is an inline string.
 */
import { zipSync, strToU8 } from "fflate";
import type { ColumnKind, Report } from "@/domain/report-builder";
import { rawCell, safeText } from "./cells";

const Style = {
  Text: 0,
  Bold: 1,
  Money: 2,
  Percent: 3,
  BoldMoney: 4,
  BoldPercent: 5,
  Title: 6,
  Number: 7,
  Date: 8,
  BoldNumber: 9,
  Muted: 10,
} as const;
type Style = (typeof Style)[keyof typeof Style];

const STYLES = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
<numFmts count="2"><numFmt numFmtId="164" formatCode="#,##0.00;[Red]-#,##0.00"/><numFmt numFmtId="165" formatCode="d mmm yyyy"/></numFmts>
<fonts count="4"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="14"/><name val="Calibri"/></font><font><sz val="10"/><color rgb="FF6B7280"/><name val="Calibri"/></font></fonts>
<fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills>
<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>
<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
<cellXfs count="11">
<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>
<xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/>
<xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>
<xf numFmtId="10" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>
<xf numFmtId="164" fontId="1" fillId="0" borderId="0" xfId="0" applyNumberFormat="1" applyFont="1"/>
<xf numFmtId="10" fontId="1" fillId="0" borderId="0" xfId="0" applyNumberFormat="1" applyFont="1"/>
<xf numFmtId="0" fontId="2" fillId="0" borderId="0" xfId="0" applyFont="1"/>
<xf numFmtId="3" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>
<xf numFmtId="165" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>
<xf numFmtId="3" fontId="1" fillId="0" borderId="0" xfId="0" applyNumberFormat="1" applyFont="1"/>
<xf numFmtId="0" fontId="3" fillId="0" borderId="0" xfId="0" applyFont="1"/>
</cellXfs>
<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>
</styleSheet>`;

/** Characters XML 1.0 does not allow are dropped; the rest are escaped. */
export function xmlText(value: string): string {
  return value
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F￾￿]/g, "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/** Column letters: 0 -> A, 25 -> Z, 26 -> AA. */
export function columnName(index: number): string {
  let n = index + 1;
  let out = "";
  while (n > 0) {
    const r = (n - 1) % 26;
    out = String.fromCharCode(65 + r) + out;
    n = Math.floor((n - 1) / 26);
  }
  return out;
}

/** Excel's day number for a date (days since 30 December 1899). */
export function excelDate(iso: string): number {
  const [y, m, d] = iso.split("-").map(Number);
  return Math.round((Date.UTC(y, m - 1, d) - Date.UTC(1899, 11, 30)) / 86_400_000);
}

type SheetCell = { v: string | number | null; s: Style };

interface Sheet {
  name: string;
  rows: SheetCell[][];
  widths: number[];
}

function styleFor(kind: ColumnKind, bold: boolean): Style {
  switch (kind) {
    case "money": return bold ? Style.BoldMoney : Style.Money;
    case "percent": return bold ? Style.BoldPercent : Style.Percent;
    case "number": return bold ? Style.BoldNumber : Style.Number;
    case "date": return Style.Date;
    default: return bold ? Style.Bold : Style.Text;
  }
}

function sheetXml(sheet: Sheet): string {
  const rows = sheet.rows
    .map((cells, r) => {
      const xml = cells
        .map((c, i) => {
          if (c.v == null || c.v === "") return "";
          const ref = `${columnName(i)}${r + 1}`;
          if (typeof c.v === "number") return `<c r="${ref}" s="${c.s}"><v>${c.v}</v></c>`;
          return `<c r="${ref}" s="${c.s}" t="inlineStr"><is><t xml:space="preserve">${xmlText(c.v)}</t></is></c>`;
        })
        .join("");
      return `<row r="${r + 1}">${xml}</row>`;
    })
    .join("");
  const cols = sheet.widths.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${Math.min(60, Math.max(8, w + 2))}" customWidth="1"/>`).join("");
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetViews><sheetView workbookViewId="0"/></sheetViews>${cols ? `<cols>${cols}</cols>` : ""}<sheetData>${rows}</sheetData></worksheet>`;
}

/** Sheet names: at most 31 characters, none of []:*?/\, unique. */
export function sheetName(name: string, taken: Set<string>): string {
  const base = name.replace(/[[\]:*?/\\]/g, " ").replace(/\s+/g, " ").trim().slice(0, 31).trim() || "Sheet";
  let out = base;
  for (let i = 2; taken.has(out.toLowerCase()); i++) out = `${base.slice(0, 28).trim()} ${i}`;
  taken.add(out.toLowerCase());
  return out;
}

function widthOf(cell: SheetCell): number {
  if (cell.v == null) return 0;
  if (typeof cell.v === "number") return cell.s === Style.Money || cell.s === Style.BoldMoney ? String(Math.round(Math.abs(cell.v))).length * 1.35 + 5 : 10;
  return cell.v.length;
}

function buildSheets(report: Report, decimals: number): Sheet[] {
  const taken = new Set<string>();
  const summary: Sheet = { name: sheetName("Summary", taken), rows: [], widths: [] };
  summary.rows.push([{ v: report.title, s: Style.Title }]);
  summary.rows.push([{ v: report.period, s: Style.Text }]);
  summary.rows.push([{ v: `Amounts in ${report.currency}`, s: Style.Muted }]);
  summary.rows.push([]);
  for (const f of report.figures) {
    const v = rawCell(f.value, f.kind, decimals);
    summary.rows.push([{ v: f.label, s: Style.Text }, { v: typeof v === "string" ? safeText(v) : v, s: styleFor(f.kind, true) }]);
  }
  if (report.notes.length) summary.rows.push([]);
  for (const n of report.notes) summary.rows.push([{ v: n, s: Style.Muted }]);
  summary.widths = [32, 22];

  const sheets = [summary];
  for (const t of report.tables) {
    const sheet: Sheet = { name: sheetName(t.title, taken), rows: [], widths: [] };
    sheet.rows.push(t.columns.map((c) => ({ v: c.kind === "money" ? `${c.label} (${report.currency})` : c.label, s: Style.Bold })));
    const line = (r: Record<string, unknown>, bold: boolean) =>
      t.columns.map((c) => {
        const raw = r[c.key] as string | number | null | undefined;
        if (c.kind === "date" && typeof raw === "string" && /^\d{4}-\d{2}-\d{2}$/.test(raw)) return { v: excelDate(raw), s: Style.Date };
        const v = rawCell(raw ?? null, c.kind, decimals);
        return { v: typeof v === "string" ? safeText(v) : v, s: styleFor(typeof v === "string" ? "text" : c.kind, bold) };
      });
    for (const r of t.rows) sheet.rows.push(line(r, false));
    if (t.totals) sheet.rows.push(line(t.totals, true));
    sheet.widths = t.columns.map((_, i) => Math.max(...sheet.rows.map((row) => (row[i] ? widthOf(row[i]) : 0))));
    sheets.push(sheet);
  }
  return sheets;
}

/** The report as an .xlsx file: a Summary sheet, then one sheet per table. */
export function reportToXlsx(report: Report, decimals: number): Uint8Array {
  const sheets = buildSheets(report, decimals);
  const files: Record<string, Uint8Array> = {
    "[Content_Types].xml": strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>${sheets.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join("")}<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/></Types>`),
    "_rels/.rels": strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/></Relationships>`),
    "docProps/core.xml": strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>${xmlText(`${report.title}, ${report.period}`)}</dc:title><dc:creator>BudgetBook</dc:creator></cp:coreProperties>`),
    "xl/workbook.xml": strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>${sheets.map((s, i) => `<sheet name="${xmlText(s.name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join("")}</sheets></workbook>`),
    "xl/_rels/workbook.xml.rels": strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${sheets.map((_, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join("")}<Relationship Id="rId${sheets.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`),
    "xl/styles.xml": strToU8(STYLES),
  };
  sheets.forEach((s, i) => (files[`xl/worksheets/sheet${i + 1}.xml`] = strToU8(sheetXml(s))));
  return zipSync(files, { level: 6, mtime: new Date("2026-01-01T00:00:00Z") });
}
