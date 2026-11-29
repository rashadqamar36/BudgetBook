import { strFromU8, unzipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { PKR_FORMAT } from "@/domain/money";
import type { Report } from "@/domain/report-builder";
import { displayCell, exportName, minorToDecimal, rawCell, safeText } from "../cells";
import { reportToCsv } from "../csv";
import { pdfSafe } from "../pdf";
import { columnName, excelDate, reportToXlsx, sheetName, xmlText } from "../xlsx";

const report: Report = {
  id: "categories",
  title: "Spending by category",
  period: "November 2026",
  currency: "PKR",
  figures: [
    { label: "Spending", value: 80_000_00, kind: "money" },
    { label: "Largest", value: "=HYPERLINK(\"x\")", kind: "text" },
    { label: "Savings rate", value: 0.6, kind: "percent" },
  ],
  chart: null,
  tables: [
    {
      title: "Spending",
      columns: [
        { key: "category", label: "Category", kind: "text" },
        { key: "date", label: "Date", kind: "date" },
        { key: "amount", label: "Amount", kind: "money" },
        { key: "share", label: "Share", kind: "percent" },
      ],
      rows: [
        { category: "Food, \"eating out\"", date: "2026-11-03", amount: 12_345_67, share: 0.15432 },
        { category: "-refund", date: null, amount: -1_000_05, share: null },
        { category: "<Rent & bills>", date: "2026-11-02", amount: 5, share: 0 },
      ],
      totals: { category: "Total", date: null, amount: 11_345_67, share: 1 },
    },
    { title: "Spending", columns: [{ key: "a", label: "A", kind: "text" }], rows: [] },
  ],
  notes: ["Transfers are not spending."],
};

describe("cells", () => {
  it("writes minor units as exact decimals", () => {
    expect(minorToDecimal(1_234_567, 2)).toBe("12345.67");
    expect(minorToDecimal(5, 2)).toBe("0.05");
    expect(minorToDecimal(-1_000_05, 2)).toBe("-1000.05");
    expect(minorToDecimal(0, 2)).toBe("0.00");
    expect(minorToDecimal(1500, 0)).toBe("1500");
    expect(rawCell(12_345_67, "money", 2)).toBe(12345.67);
    expect(rawCell(0.154321, "percent", 2)).toBe(0.1543);
    expect(rawCell(null, "money", 2)).toBeNull();
  });

  it("formats for screens and PDFs", () => {
    expect(displayCell(125_000_00, "money", PKR_FORMAT)).toBe("Rs. 125,000.00");
    expect(displayCell(0.25, "percent", PKR_FORMAT)).toBe("25.0%");
    expect(displayCell("2026-11-03", "date", PKR_FORMAT)).toBe("3 November 2026");
    expect(displayCell(null, "money", PKR_FORMAT)).toBe("–");
    expect(displayCell(null, "text", PKR_FORMAT)).toBe("");
    expect(displayCell(12345, "number", PKR_FORMAT)).toBe("12,345");
  });

  it("guards text that a spreadsheet would run as a formula", () => {
    for (const t of ["=1+1", "+92", "-5", "@SUM(A1)", "\tx"]) expect(safeText(t)).toBe(`'${t}`);
    expect(safeText("Food")).toBe("Food");
  });

  it("makes safe file names", () => {
    expect(exportName("Monthly summary", "November 2026")).toBe("budgetbook-monthly-summary-november-2026");
    expect(exportName("Account balances", "As of 29 November 2026")).toMatch(/^budgetbook-[a-z0-9-]+$/);
  });
});

describe("CSV", () => {
  const csv = reportToCsv(report, 2);
  const lines = csv.slice(1).split("\r\n");

  it("starts with a byte order mark and uses CRLF", () => {
    expect(csv.charCodeAt(0)).toBe(0xfeff);
    expect(csv).not.toMatch(/[^\r]\n/);
  });

  it("writes plain numbers, quotes where needed, and guards formulas", () => {
    expect(lines[0]).toBe("Spending by category");
    expect(lines[1]).toBe("November 2026,Currency: PKR");
    expect(lines).toContain("Category,Date,Amount (PKR),Share");
    expect(lines).toContain('"Food, ""eating out""",2026-11-03,12345.67,0.1543');
    expect(lines).toContain("'-refund,,-1000.05,");
    expect(lines).toContain("<Rent & bills>,2026-11-02,0.05,0");
    expect(lines).toContain("Total,,11345.67,1");
  });
});

describe("Excel", () => {
  const files = unzipSync(reportToXlsx(report, 2));
  const text = (name: string) => strFromU8(files[name]);

  it("is a workbook with a summary sheet and one sheet per table", () => {
    expect(Object.keys(files)).toEqual(expect.arrayContaining([
      "[Content_Types].xml", "_rels/.rels", "xl/workbook.xml", "xl/_rels/workbook.xml.rels", "xl/styles.xml",
      "xl/worksheets/sheet1.xml", "xl/worksheets/sheet2.xml", "xl/worksheets/sheet3.xml",
    ]));
    const wb = text("xl/workbook.xml");
    expect(wb).toContain('name="Summary"');
    expect(wb).toContain('name="Spending"');
    expect(wb).toContain('name="Spending 2"');
    expect(text("[Content_Types].xml")).toContain("/xl/worksheets/sheet3.xml");
  });

  it("stores amounts as numbers, dates as dates, and escapes text", () => {
    const sheet = text("xl/worksheets/sheet2.xml");
    expect(sheet).toContain('<c r="C2" s="2"><v>12345.67</v></c>');
    expect(sheet).toContain(`<c r="B2" s="8"><v>${excelDate("2026-11-03")}</v></c>`);
    expect(sheet).toContain('<c r="D2" s="3"><v>0.1543</v></c>');
    expect(sheet).toContain("&lt;Rent &amp; bills&gt;");
    expect(sheet).toContain("'-refund");
    expect(sheet).toContain('<c r="C5" s="4"><v>11345.67</v></c>'); // bold total
    const summary = text("xl/worksheets/sheet1.xml");
    expect(summary).toContain("'=HYPERLINK(&quot;x&quot;)");
    expect(summary).toContain("<v>80000</v>");
  });

  it("is the same file for the same report", () => {
    expect(reportToXlsx(report, 2)).toEqual(reportToXlsx(report, 2));
  });

  it("has the helpers it relies on", () => {
    expect([0, 25, 26, 701, 702].map(columnName)).toEqual(["A", "Z", "AA", "ZZ", "AAA"]);
    expect(excelDate("1900-03-01")).toBe(61);
    expect(excelDate("2026-11-29")).toBe(46355);
    expect(xmlText("a\u0001b\"c")).toBe("ab&quot;c");
    const taken = new Set<string>();
    expect(sheetName("Balances on 29 November 2026 [end]", taken)).toBe("Balances on 29 November 2026 en");
    expect(sheetName("a/b:c", taken)).toBe("a b c");
    expect(sheetName("", taken)).toBe("Sheet");
    expect(sheetName("A B C", taken)).toBe("A B C 2");
  });
});

describe("PDF text", () => {
  it("keeps Latin-1 and replaces what the built-in fonts cannot draw", () => {
    expect(pdfSafe("Rs. 1,000.00 – “fees” …")).toBe('Rs. 1,000.00 - "fees" ...');
    expect(pdfSafe("Café")).toBe("Café");
    expect(pdfSafe("کھانا")).toBe("?????");
  });
});
