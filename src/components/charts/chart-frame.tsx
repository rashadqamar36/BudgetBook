"use client";

import { Table2, BarChart3 } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Card } from "@/components/ui/card";
import { cn } from "@/lib/utils";

/** Width of an element, kept up to date as the layout changes. */
export function useWidth<T extends HTMLElement>() {
  const ref = useRef<T | null>(null);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(([entry]) => setWidth(Math.floor(entry.contentRect.width)));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, width] as const;
}

export interface LegendItem {
  label: string;
  /** CSS color, normally a var(--chart-n) token */
  color: string;
  shape?: "square" | "line";
}

export function Legend({ items }: { items: LegendItem[] }) {
  return (
    <ul className="flex flex-wrap gap-1.5 text-xs font-medium text-secondary-foreground">
      {items.map((i) => (
        <li key={i.label} className="flex items-center gap-1.5 rounded-full bg-secondary px-2.5 py-1">
          <span
            aria-hidden
            className={cn("inline-block", i.shape === "line" ? "h-1 w-3 rounded-full" : "size-2.5 rounded-full")}
            style={{ background: i.color }}
          />
          {i.label}
        </li>
      ))}
    </ul>
  );
}

/**
 * A card around a chart: title, optional legend, and a switch to see the same
 * numbers as a table (for screen readers, colour-blind readers and exact values).
 */
export function ChartCard({
  title,
  subtitle,
  legend,
  table,
  children,
  className,
}: {
  title: string;
  subtitle?: ReactNode;
  legend?: LegendItem[];
  table?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  const [asTable, setAsTable] = useState(false);
  return (
    <Card className={cn("gap-4", className)}>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 className="text-[17px] font-semibold leading-tight tracking-tight">{title}</h3>
          {subtitle && <p className="mt-1 text-sm text-muted-foreground">{subtitle}</p>}
        </div>
        {table && (
          <button
            type="button"
            onClick={() => setAsTable((v) => !v)}
            className="-mr-1 -mt-1 grid size-9 shrink-0 place-items-center rounded-full bg-secondary text-muted-foreground hover:bg-accent hover:text-accent-foreground"
            aria-pressed={asTable}
            aria-label={asTable ? "Show as chart" : "Show as table"}
            title={asTable ? "Show as chart" : "Show as table"}
          >
            {asTable ? <BarChart3 className="size-4" /> : <Table2 className="size-4" />}
          </button>
        )}
      </div>
      {legend && legend.length > 1 && !asTable && <Legend items={legend} />}
      {asTable ? <div className="overflow-x-auto">{table}</div> : children}
    </Card>
  );
}

export function DataTable({ head, rows }: { head: string[]; rows: ReactNode[][] }) {
  return (
    <table className="w-full text-sm tabular-nums">
      <thead>
        <tr className="border-b text-left text-xs text-muted-foreground">
          {head.map((h, i) => (
            <th key={h} className={cn("py-2 font-medium", i > 0 && "text-right")}>{h}</th>
          ))}
        </tr>
      </thead>
      <tbody>
        {rows.map((r, ri) => (
          <tr key={ri} className="border-b last:border-0">
            {r.map((c, ci) => (
              <td key={ci} className={cn("py-2", ci > 0 && "text-right")}>{c}</td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/** A floating label that follows the pointer inside a chart. */
export function Tooltip({ x, y, width, children }: { x: number; y: number; width: number; children: ReactNode }) {
  const flip = x > width / 2;
  return (
    <div
      role="status"
      className="pointer-events-none absolute z-10 min-w-36 rounded-2xl border bg-popover/95 backdrop-blur px-3 py-2 text-xs text-popover-foreground shadow-lg"
      style={{ top: Math.max(0, y), left: flip ? undefined : x + 12, right: flip ? width - x + 12 : undefined }}
    >
      {children}
    </div>
  );
}

export function TooltipRow({ color, label, value }: { color?: string; label: string; value: string }) {
  return (
    <div className="flex items-center justify-between gap-4 py-0.5">
      <span className="flex items-center gap-1.5 text-muted-foreground">
        {color && <span aria-hidden className="size-2 rounded-full" style={{ background: color }} />}
        {label}
      </span>
      <span className="font-medium tabular-nums">{value}</span>
    </div>
  );
}
