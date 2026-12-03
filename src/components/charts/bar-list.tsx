import { AlertTriangle, CircleCheck, OctagonAlert } from "lucide-react";
import { cn } from "@/lib/utils";

export interface BarListItem {
  key: string;
  label: string;
  value: number;
  /** 0..1 */
  share: number;
  /** Bar colour; one hue (chart-1) when left out */
  color?: string;
}

/**
 * Horizontal bars with the name, amount and share written out, so the numbers
 * never depend on reading a colour. One hue: the bars only show size.
 */
export function BarList({ items, formatValue }: { items: BarListItem[]; formatValue: (v: number) => string }) {
  const max = Math.max(...items.map((i) => i.value), 1);
  return (
    <ul className="flex flex-col gap-3">
      {items.map((i) => (
        <li key={i.key} className="flex flex-col gap-1.5">
          <div className="flex items-baseline justify-between gap-3 text-sm">
            <span className="flex min-w-0 items-center gap-2">
              {i.color && <span aria-hidden className="size-2.5 shrink-0 rounded-full" style={{ background: i.color }} />}
              <span className="truncate">{i.label}</span>
            </span>
            <span className="shrink-0 tabular-nums">
              <span className="font-medium">{formatValue(i.value)}</span>
              <span className="ml-2 inline-block w-10 text-right text-xs text-muted-foreground">{Math.round(i.share * 100)}%</span>
            </span>
          </div>
          <div className="h-2 rounded-full bg-chart-grid">
            <div className="h-2 rounded-full bg-chart-1" style={{ width: `${Math.max(2, (i.value / max) * 100)}%`, background: i.color }} />
          </div>
        </li>
      ))}
    </ul>
  );
}

export type MeterStatus = "ok" | "near" | "over";

export function meterStatus(ratio: number, alertAt = 0.8): MeterStatus {
  return ratio > 1 ? "over" : ratio >= alertAt ? "near" : "ok";
}

const STATUS = {
  ok: { icon: CircleCheck, label: "On track", fill: "bg-chart-1", text: "text-muted-foreground" },
  near: { icon: AlertTriangle, label: "Close to the limit", fill: "bg-warning", text: "text-foreground" },
  over: { icon: OctagonAlert, label: "Over budget", fill: "bg-destructive", text: "text-destructive" },
} as const;

/** A progress meter whose fill colour, icon and label all carry the state. */
export function Meter({ ratio, alertAt, labels, className }: { ratio: number; alertAt?: number; labels?: Partial<Record<MeterStatus, string>>; className?: string }) {
  const status = meterStatus(ratio, alertAt);
  const s = { ...STATUS[status], label: labels?.[status] ?? STATUS[status].label };
  const Icon = s.icon;
  return (
    <div className={cn("flex flex-col gap-2", className)}>
      <div
        className="h-3 overflow-hidden rounded-full bg-chart-track"
        role="meter"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(ratio * 100)}
        aria-label={`${Math.round(ratio * 100)}% used, ${s.label.toLowerCase()}`}
      >
        <div className={cn("h-full rounded-full transition-[width]", s.fill)} style={{ width: `${Math.min(100, ratio * 100)}%` }} />
      </div>
      <p className={cn("flex items-center gap-1.5 text-xs font-medium", s.text)}>
        <Icon className="size-3.5" /> {s.label}
      </p>
    </div>
  );
}
