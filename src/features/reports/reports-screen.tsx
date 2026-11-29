"use client";

import { BarChart3, CalendarDays, CalendarRange, CreditCard, Landmark, PiggyBank, Tags, TrendingUp, type LucideIcon } from "lucide-react";
import { useMemo } from "react";
import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";
import { currentMonth, resolvePeriod, type Period } from "@/domain/periods";
import { buildReport, REPORT_IDS, REPORTS, type ReportId } from "@/domain/report-builder";
import { KIND_LABELS } from "@/features/accounts/appearance";
import { PeriodPicker } from "@/features/dashboard/period-filter";
import type { LiveLedger } from "@/features/ledger/use-ledger";
import { useMoney } from "@/features/profile/use-money";
import { cn } from "@/lib/utils";
import { ReportView } from "./report-view";

const ICONS: Record<ReportId, LucideIcon> = {
  daily: CalendarDays,
  monthly: CalendarRange,
  annual: BarChart3,
  categories: Tags,
  accounts: Landmark,
  cards: CreditCard,
  savings: PiggyBank,
  networth: TrendingUp,
};

const SHORT: Record<ReportId, string> = {
  daily: "Daily",
  monthly: "Monthly",
  annual: "Annual",
  categories: "Categories",
  accounts: "Balances",
  cards: "Cards",
  savings: "Savings",
  networth: "Net worth",
};

interface ReportsState {
  report: ReportId;
  /** null: this month (or this year for the annual report), worked out each day */
  period: Period | null;
  setReport: (r: ReportId) => void;
  setPeriod: (p: Period | null) => void;
}

/** The chosen report and period, remembered for this browser tab. */
const useReportsStore = create<ReportsState>()(
  persist((set) => ({ report: "monthly", period: null, setReport: (report) => set({ report }), setPeriod: (period) => set({ period }) }), {
    name: "budgetbook-reports",
    storage: createJSONStorage(() => sessionStorage),
  }),
);

/** The period a report needs, from whatever was chosen before (a year for the annual report, a month for the monthly one). */
function periodFor(id: ReportId, chosen: Period | null, today: string): Period {
  const kind = REPORTS[id].period;
  const now = currentMonth(today) as Extract<Period, { kind: "month" }>;
  const p = chosen ?? now;
  if (kind === "year") return p.kind === "year" ? p : { kind: "year", year: Number(resolvePeriod(p).to.slice(0, 4)) };
  if (kind === "month" || kind === "months") {
    if (p.kind === "month") return p;
    const end = resolvePeriod(p).to;
    const last = end > today ? today : end;
    return { kind: "month", year: Number(last.slice(0, 4)), month: Number(last.slice(5, 7)) };
  }
  return p;
}

const PERIOD_HINT: Record<(typeof REPORTS)[ReportId]["period"], string> = {
  range: "",
  month: "",
  year: "",
  asOf: "Balances at the end of the period (or today).",
  months: "The 12 months ending with this month.",
};

export function ReportsScreen({ ledger }: { ledger: LiveLedger }) {
  const { today, currency, format } = useMoney();
  const { report: id, period: chosen, setReport, setPeriod } = useReportsStore();
  const period = periodFor(id, chosen, today);
  const resolved = resolvePeriod(period);
  const kind = REPORTS[id].period;
  const kinds = kind === "year" ? (["year"] as const) : kind === "month" || kind === "months" ? (["month"] as const) : (["month", "year", "custom"] as const);

  const report = useMemo(
    () =>
      buildReport(id, {
        ledger,
        live: ledger.live,
        categories: ledger.categories,
        currency,
        today,
        from: resolved.from,
        to: resolved.to,
        label: resolved.label,
        kindLabel: (k) => KIND_LABELS[k],
      }),
    [id, ledger, currency, today, resolved.from, resolved.to, resolved.label],
  );

  return (
    <div className="flex flex-col gap-5">
      <div role="tablist" aria-label="Report" className="-mx-4 flex gap-2 overflow-x-auto px-4 pb-1 [scrollbar-width:none] md:mx-0 md:flex-wrap md:px-0">
        {REPORT_IDS.map((r) => {
          const Icon = ICONS[r];
          return (
            <button key={r} type="button" role="tab" aria-selected={r === id} title={REPORTS[r].title} onClick={() => setReport(r)}
              className={cn("flex h-9 shrink-0 items-center gap-1.5 rounded-full border px-3.5 text-sm font-medium text-muted-foreground transition-colors", r === id && "border-primary bg-primary text-primary-foreground")}>
              <Icon className="size-4" /> {SHORT[r]}
            </button>
          );
        })}
      </div>

      <div className="flex flex-col gap-1">
        <PeriodPicker key={kind} today={today} period={period} onChange={setPeriod} kinds={kinds} />
        {PERIOD_HINT[kind] && <p className="text-xs text-muted-foreground">{PERIOD_HINT[kind]}</p>}
      </div>

      <ReportView report={report} format={format} today={today} />
    </div>
  );
}
