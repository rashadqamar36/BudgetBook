"use client";

import { ChevronLeft, ChevronRight } from "lucide-react";
import { useState } from "react";
import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { currentMonth, isIsoDate, resolvePeriod, shiftMonth, type IsoDate, type Period } from "@/domain/periods";
import { cn } from "@/lib/utils";

interface PeriodState {
  /** null means "this month", worked out fresh each day */
  period: Period | null;
  setPeriod: (p: Period | null) => void;
}

/** The dashboard period, remembered for this browser tab. */
export const usePeriodStore = create<PeriodState>()(
  persist((set) => ({ period: null, setPeriod: (period) => set({ period }) }), {
    name: "budgetbook-period",
    storage: createJSONStorage(() => sessionStorage),
  }),
);

export function usePeriod(today: IsoDate): Period {
  const period = usePeriodStore((s) => s.period);
  return period ?? currentMonth(today);
}

function step(p: Period, by: number): Period {
  switch (p.kind) {
    case "month": {
      const key = shiftMonth(`${p.year}-${String(p.month).padStart(2, "0")}`, by);
      return { kind: "month", year: Number(key.slice(0, 4)), month: Number(key.slice(5, 7)) };
    }
    case "year":
      return { kind: "year", year: p.year + by };
    case "custom":
      return p;
  }
}

const KINDS = [
  { kind: "month", label: "Month" },
  { kind: "year", label: "Year" },
  { kind: "custom", label: "Custom" },
] as const;

/** The dashboard's period, remembered for this tab. */
export function PeriodFilter({ today }: { today: IsoDate }) {
  const period = usePeriod(today);
  const setPeriod = usePeriodStore((s) => s.setPeriod);
  return <PeriodPicker today={today} period={period} onChange={setPeriod} />;
}

/**
 * Month, year or custom dates, with previous and next. onChange(null) means
 * "this month". `kinds` limits the choices (a yearly report offers only years).
 */
export function PeriodPicker({ today, period, onChange: setPeriod, kinds = ["month", "year", "custom"] }: {
  today: IsoDate;
  period: Period;
  onChange: (p: Period | null) => void;
  kinds?: readonly ("month" | "year" | "custom")[];
}) {
  const resolved = resolvePeriod(period);
  const [editing, setEditing] = useState(false);
  const [from, setFrom] = useState(resolved.from);
  const [to, setTo] = useState(resolved.to);
  const fromOk = isIsoDate(from);
  const toOk = isIsoDate(to);
  const isCurrent = period.kind === "month" && resolved.from <= today && today <= resolved.to;
  const nextDisabled = period.kind !== "custom" && resolved.to >= today;

  const choose = (kind: (typeof KINDS)[number]["kind"]) => {
    const now = currentMonth(today) as Extract<Period, { kind: "month" }>;
    if (kind === "month") setPeriod(null);
    if (kind === "year") setPeriod({ kind: "year", year: now.year });
    if (kind === "custom") {
      setFrom(resolved.from);
      setTo(resolved.to > today ? today : resolved.to);
      setEditing(true);
    } else setEditing(false);
  };

  const showCustom = editing || period.kind === "custom";

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        {kinds.length > 1 && <div role="radiogroup" aria-label="Period" className="inline-flex rounded-full bg-card p-1 shadow-[var(--shadow-card)] dark:border">
          {KINDS.filter((k) => kinds.includes(k.kind)).map(({ kind, label }) => {
            const active = (showCustom ? "custom" : period.kind) === kind;
            return (
              <button
                key={kind}
                type="button"
                role="radio"
                aria-checked={active}
                onClick={() => choose(kind)}
                className={cn(
                  "h-8 rounded-full px-3.5 text-sm font-medium text-muted-foreground transition-colors",
                  active && "bg-primary text-primary-foreground shadow-sm shadow-primary/25",
                )}
              >
                {label}
              </button>
            );
          })}
        </div>}

        {!showCustom && (
          <div className="flex items-center gap-1 rounded-full bg-card p-1 shadow-[var(--shadow-card)] dark:border">
            <Button variant="ghost" size="icon" className="size-8" aria-label="Previous period" onClick={() => setPeriod(step(period, -1))}>
              <ChevronLeft />
            </Button>
            <span className="min-w-28 text-center text-sm font-medium tabular-nums" aria-live="polite">
              {isCurrent ? "This month" : resolved.label}
            </span>
            <Button
              variant="ghost"
              size="icon"
              className="size-8"
              aria-label="Next period"
              disabled={nextDisabled}
              onClick={() => {
                const next = step(period, 1);
                const r = resolvePeriod(next);
                setPeriod(next.kind === "month" && r.from <= today && today <= r.to ? null : next);
              }}
            >
              <ChevronRight />
            </Button>
          </div>
        )}
      </div>

      {showCustom && (
        <form
          className="flex flex-wrap items-end gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            if (!fromOk || !toOk) return;
            setPeriod({ kind: "custom", from, to });
            setEditing(false);
          }}
        >
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="period-from">From</Label>
            <Input id="period-from" type="date" value={from} max={to || undefined} onChange={(e) => setFrom(e.target.value)} aria-invalid={!fromOk} className="h-10 w-40" />
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="period-to">To</Label>
            <Input id="period-to" type="date" value={to} min={from || undefined} onChange={(e) => setTo(e.target.value)} aria-invalid={!toOk} className="h-10 w-40" />
          </div>
          <Button type="submit" size="sm" className="h-10" disabled={!fromOk || !toOk}>
            Apply
          </Button>
          {period.kind === "custom" && !editing && (
            <span className="text-sm text-muted-foreground">{resolved.label}</span>
          )}
        </form>
      )}
    </div>
  );
}
