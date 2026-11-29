"use client";

import { FileDown, FileSpreadsheet, FileText, Loader2 } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { ChartCard } from "@/components/charts/chart-frame";
import { ColumnChart } from "@/components/charts/column-chart";
import { LineChart } from "@/components/charts/line-chart";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { formatCompact, type MoneyFormat } from "@/domain/money";
import { formatDay } from "@/domain/periods";
import type { Report, ReportTable } from "@/domain/report-builder";
import { cn } from "@/lib/utils";
import { displayCell, exportName } from "./cells";
import { reportToCsv } from "./csv";
import { saveFile } from "./save-file";
import { reportToXlsx } from "./xlsx";

const COLORS = ["var(--chart-1)", "var(--chart-2)"];

function TableCard({ table, format }: { table: ReportTable; format: MoneyFormat }) {
  const right = (kind: string) => kind !== "text" && kind !== "date";
  return (
    <Card className="gap-3">
      <h3 className="text-base font-semibold">{table.title}</h3>
      {table.rows.length === 0 ? (
        <p className="text-sm text-muted-foreground">Nothing in this period.</p>
      ) : (
        <div className="-mx-1 overflow-x-auto px-1">
          <table className="w-full text-sm tabular-nums" data-testid="report-table">
            <thead>
              <tr className="border-b text-xs text-muted-foreground">
                {table.columns.map((c) => (
                  <th key={c.key} className={cn("whitespace-nowrap py-2 pr-3 font-medium last:pr-0", right(c.kind) ? "text-right" : "text-left")}>{c.label}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {table.rows.map((r, i) => (
                <tr key={i} className="border-b last:border-0">
                  {table.columns.map((c) => {
                    const v = r[c.key] ?? null;
                    return (
                      <td key={c.key} className={cn("whitespace-nowrap py-2 pr-3 last:pr-0", right(c.kind) ? "text-right" : "text-left", c.kind === "money" && typeof v === "number" && v < 0 && "text-destructive")}>
                        {displayCell(v, c.kind, format)}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
            {table.totals && (
              <tfoot>
                <tr className="border-t font-semibold">
                  {table.columns.map((c) => (
                    <td key={c.key} className={cn("whitespace-nowrap py-2 pr-3 last:pr-0", right(c.kind) ? "text-right" : "text-left")}>{displayCell(table.totals![c.key] ?? null, c.kind, format)}</td>
                  ))}
                </tr>
              </tfoot>
            )}
          </table>
        </div>
      )}
    </Card>
  );
}

/** Figures, chart and tables of one report, with PDF, Excel and CSV exports of the same numbers. */
export function ReportView({ report, format, today }: { report: Report; format: MoneyFormat; today: string }) {
  const [busy, setBusy] = useState<string | null>(null);
  const money = (v: number) => displayCell(v, "money", format);
  const axis = (v: number) => formatCompact(v, format, { showSymbol: false });
  const name = exportName(report.title, report.period);
  const hasChart = report.chart && report.chart.series.some((s) => s.values.some((v) => v !== 0));

  const run = async (kind: "pdf" | "xlsx" | "csv") => {
    setBusy(kind);
    try {
      let blob: Blob;
      if (kind === "csv") blob = new Blob([reportToCsv(report, format.decimals)], { type: "text/csv;charset=utf-8" });
      else if (kind === "xlsx") blob = new Blob([reportToXlsx(report, format.decimals) as Uint8Array<ArrayBuffer>], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
      else blob = await (await import("./pdf")).reportToPdf(report, format, formatDay(today, "long"));
      const result = await saveFile(blob, `${name}.${kind}`);
      if (result !== "cancelled") toast.success(`${kind === "xlsx" ? "Excel" : kind.toUpperCase()} file ready`);
    } catch (e) {
      toast.error(e instanceof Error ? `Could not export: ${e.message}` : "Could not export.");
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="flex flex-col gap-4" data-testid="report">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <h2 className="text-lg font-semibold" data-testid="report-title">{report.title}</h2>
          <p className="text-sm text-muted-foreground" data-testid="report-period">{report.period}</p>
        </div>
        <div className="flex gap-2" role="group" aria-label="Export">
          {([
            ["pdf", "PDF", FileText],
            ["xlsx", "Excel", FileSpreadsheet],
            ["csv", "CSV", FileDown],
          ] as const).map(([kind, label, Icon]) => (
            <Button key={kind} variant="outline" size="sm" disabled={busy != null} onClick={() => void run(kind)} aria-label={`Export ${label}`}>
              {busy === kind ? <Loader2 className="animate-spin" /> : <Icon />} {label}
            </Button>
          ))}
        </div>
      </div>

      <div className="grid grid-cols-2 gap-3 md:grid-cols-3">
        {report.figures.map((f) => (
          <Card key={f.label} className="gap-1 p-4">
            <p className="text-xs text-muted-foreground">{f.label}</p>
            <p className={cn("truncate text-base font-semibold tabular-nums", f.kind === "money" && typeof f.value === "number" && f.value < 0 && "text-destructive")} data-testid="report-figure" data-label={f.label}>
              {displayCell(f.value, f.kind, format)}
            </p>
          </Card>
        ))}
      </div>

      {hasChart && report.chart && (
        <ChartCard
          title={report.chart.title}
          subtitle={report.period}
          legend={report.chart.series.map((s, i) => ({ label: s.label, color: COLORS[i % COLORS.length] }))}
        >
          {report.chart.kind === "columns" ? (
            <ColumnChart
              ariaLabel={`${report.title}, ${report.period}`}
              labels={report.chart.labels}
              fullLabels={report.chart.fullLabels}
              series={report.chart.series.map((s, i) => ({ ...s, color: COLORS[i % COLORS.length] }))}
              formatValue={money}
              formatAxis={axis}
            />
          ) : (
            <LineChart
              ariaLabel={`${report.title}, ${report.period}`}
              length={report.chart.labels.length}
              xLabel={(i) => report.chart!.fullLabels[i] ?? ""}
              series={report.chart.series.map((s, i) => ({ ...s, color: COLORS[i % COLORS.length], area: i === 0 }))}
              formatValue={money}
              formatAxis={axis}
            />
          )}
        </ChartCard>
      )}

      {report.tables.map((t) => <TableCard key={t.title} table={t} format={format} />)}

      {report.notes.length > 0 && (
        <div className="flex flex-col gap-1 text-xs text-muted-foreground">
          {report.notes.map((n) => <p key={n}>{n}</p>)}
        </div>
      )}
    </div>
  );
}
