/**
 * The report as an A4 PDF, made on the device (it works offline): a header, the
 * summary figures, the chart drawn as vector shapes, then every table. jsPDF is
 * loaded only when someone exports, so it never slows the app down.
 */
import type { MoneyFormat } from "@/domain/money";
import { formatCompact } from "@/domain/money";
import type { Report, ReportChart } from "@/domain/report-builder";
import { displayCell } from "./cells";

const INK: [number, number, number] = [17, 24, 39];
const MUTED: [number, number, number] = [107, 114, 128];
const GRID: [number, number, number] = [229, 231, 235];
// Same order as the app's chart colours (income blue, spending orange)
const SERIES: [number, number, number][] = [[37, 99, 235], [234, 88, 12], [13, 148, 136]];

/** jsPDF's built-in fonts cover Latin-1 only; anything else becomes "?" rather than garbage. */
export function pdfSafe(text: string): string {
  return text
    .replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/[–—]/g, "-")
    .replace(/•/g, "*")
    .replace(/…/g, "...")
    .replace(/[^\u0000-ÿ]/g, "?");
}

type Doc = import("jspdf").jsPDF;

function drawChart(doc: Doc, chart: ReportChart, x: number, y: number, w: number, h: number, format: MoneyFormat) {
  const values = chart.series.flatMap((s) => s.values);
  const max = Math.max(0, ...values);
  const min = Math.min(0, ...values);
  const span = max - min || 1;
  const left = x + 16;
  const plotW = w - 16;
  const yOf = (v: number) => y + h - ((v - min) / span) * h;

  doc.setDrawColor(...GRID);
  doc.setLineWidth(0.2);
  doc.setFontSize(7);
  doc.setTextColor(...MUTED);
  for (let i = 0; i <= 4; i++) {
    const v = min + (span * i) / 4;
    const gy = yOf(v);
    doc.line(left, gy, left + plotW, gy);
    doc.text(pdfSafe(formatCompact(Math.round(v), format, { showSymbol: false })), left - 2, gy + 1, { align: "right" });
  }
  const n = chart.labels.length;
  const slot = plotW / Math.max(1, n);
  const step = Math.max(1, Math.ceil(n / 12));
  chart.labels.forEach((l, i) => {
    if (i % step === 0) doc.text(pdfSafe(l).slice(0, 12), left + slot * i + slot / 2, y + h + 4, { align: "center" });
  });

  if (chart.kind === "columns") {
    const bw = Math.min(8, (slot * 0.7) / chart.series.length);
    chart.series.forEach((s, si) => {
      doc.setFillColor(...SERIES[si % SERIES.length]);
      s.values.forEach((v, i) => {
        const bx = left + slot * i + slot / 2 - (bw * chart.series.length) / 2 + bw * si;
        const top = yOf(Math.max(0, v));
        const bottom = yOf(Math.min(0, v));
        if (bottom - top > 0.1) doc.rect(bx, top, bw * 0.9, bottom - top, "F");
      });
    });
  } else {
    chart.series.forEach((s, si) => {
      doc.setDrawColor(...SERIES[si % SERIES.length]);
      doc.setLineWidth(0.6);
      for (let i = 1; i < s.values.length; i++) {
        doc.line(left + slot * (i - 1) + slot / 2, yOf(s.values[i - 1]), left + slot * i + slot / 2, yOf(s.values[i]));
      }
    });
  }
  // legend
  let lx = left;
  doc.setFontSize(8);
  chart.series.forEach((s, si) => {
    doc.setFillColor(...SERIES[si % SERIES.length]);
    doc.rect(lx, y - 6, 3, 3, "F");
    doc.setTextColor(...INK);
    doc.text(pdfSafe(s.label), lx + 4.5, y - 3.6);
    lx += doc.getTextWidth(pdfSafe(s.label)) + 12;
  });
}

export async function reportToPdf(report: Report, format: MoneyFormat, generatedOn: string): Promise<Blob> {
  const [{ jsPDF }, { autoTable }] = await Promise.all([import("jspdf"), import("jspdf-autotable")]);
  const doc = new jsPDF({ unit: "mm", format: "a4", compress: true });
  doc.setProperties({ title: pdfSafe(`${report.title}, ${report.period}`), creator: "BudgetBook" });
  const pageW = doc.internal.pageSize.getWidth();
  const margin = 14;
  const width = pageW - margin * 2;

  doc.setFont("helvetica", "bold");
  doc.setFontSize(18);
  doc.setTextColor(...INK);
  doc.text(pdfSafe(report.title), margin, 20);
  doc.setFont("helvetica", "normal");
  doc.setFontSize(10);
  doc.setTextColor(...MUTED);
  doc.text(pdfSafe(`${report.period}  |  Amounts in ${report.currency}  |  Made on ${generatedOn}`), margin, 26);

  // summary figures, three per row
  let y = 34;
  const colW = width / 3;
  report.figures.forEach((f, i) => {
    const fx = margin + (i % 3) * colW;
    const fy = y + Math.floor(i / 3) * 14;
    doc.setFontSize(8);
    doc.setTextColor(...MUTED);
    doc.text(pdfSafe(f.label), fx, fy);
    doc.setFont("helvetica", "bold");
    doc.setFontSize(12);
    doc.setTextColor(...INK);
    doc.text(pdfSafe(displayCell(f.value, f.kind, format)), fx, fy + 6);
    doc.setFont("helvetica", "normal");
  });
  y += Math.ceil(report.figures.length / 3) * 14 + 4;

  if (report.chart && report.chart.series.some((s) => s.values.some((v) => v !== 0))) {
    drawChart(doc, report.chart, margin, y + 8, width, 55, format);
    y += 74;
  }

  for (const t of report.tables) {
    if (y > 250) {
      doc.addPage();
      y = 20;
    }
    doc.setFont("helvetica", "bold");
    doc.setFontSize(11);
    doc.setTextColor(...INK);
    doc.text(pdfSafe(t.title), margin, y);
    doc.setFont("helvetica", "normal");
    const halign = (kind: string) => (kind === "text" || kind === "date" ? "left" : "right") as "left" | "right";
    const body = t.rows.map((r) => t.columns.map((c) => pdfSafe(displayCell(r[c.key] ?? null, c.kind, format))));
    autoTable(doc, {
      startY: y + 2,
      margin: { left: margin, right: margin },
      head: [t.columns.map((c) => ({ content: pdfSafe(c.label), styles: { halign: halign(c.kind) } }))],
      body: body.length ? body : [[{ content: "Nothing in this period.", colSpan: t.columns.length }]],
      foot: t.totals ? [t.columns.map((c) => ({ content: pdfSafe(displayCell(t.totals![c.key] ?? null, c.kind, format)), styles: { halign: halign(c.kind) } }))] : undefined,
      showFoot: "lastPage",
      theme: "plain",
      styles: { fontSize: 8.5, cellPadding: 1.6, textColor: INK, overflow: "linebreak" },
      headStyles: { fontStyle: "bold", textColor: MUTED, lineWidth: { bottom: 0.3 }, lineColor: GRID },
      footStyles: { fontStyle: "bold", lineWidth: { top: 0.3 }, lineColor: GRID },
      alternateRowStyles: { fillColor: [249, 250, 251] },
      columnStyles: Object.fromEntries(t.columns.map((c, i) => [i, { halign: halign(c.kind) }])),
    });
    y = (doc as unknown as { lastAutoTable: { finalY: number } }).lastAutoTable.finalY + 10;
  }

  if (report.notes.length) {
    if (y > 265) {
      doc.addPage();
      y = 20;
    }
    doc.setFontSize(8);
    doc.setTextColor(...MUTED);
    for (const n of report.notes) {
      const lines = doc.splitTextToSize(pdfSafe(n), width) as string[];
      doc.text(lines, margin, y);
      y += lines.length * 4;
    }
  }

  const pages = doc.getNumberOfPages();
  for (let i = 1; i <= pages; i++) {
    doc.setPage(i);
    doc.setFontSize(8);
    doc.setTextColor(...MUTED);
    doc.text(`BudgetBook  |  Page ${i} of ${pages}`, pageW / 2, doc.internal.pageSize.getHeight() - 8, { align: "center" });
  }
  return doc.output("blob");
}
