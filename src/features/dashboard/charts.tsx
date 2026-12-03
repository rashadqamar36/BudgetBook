"use client";

import { BarList } from "@/components/charts/bar-list";
import { ChartCard, DataTable } from "@/components/charts/chart-frame";
import { ColumnChart } from "@/components/charts/column-chart";
import { LineChart } from "@/components/charts/line-chart";
import { addDaysIso, formatDay, monthLabel } from "@/domain/periods";
import type { CategorySlice, MonthPoint } from "@/domain/reports";
import type { Category } from "@/domain/types";
import { categoryColor } from "@/features/categories/appearance";

type Fmt = (minor: number) => string;

const INCOME = { label: "Income", color: "var(--chart-income)" };
const SPENDING = { label: "Spending", color: "var(--chart-expense)" };

export function IncomeVsSpendingChart({ months, money, axis }: { months: MonthPoint[]; money: Fmt; axis: Fmt }) {
  const empty = months.every((m) => m.income === 0 && m.expense === 0);
  const first = months[0]?.month;
  const last = months[months.length - 1]?.month;
  return (
    <ChartCard
      title="Income and spending"
      subtitle={first && last ? `${monthLabel(first, "long")} to ${monthLabel(last, "long")}` : undefined}
      legend={[INCOME, SPENDING]}
      table={
        <DataTable
          head={["Month", "Income", "Spending", "Saved"]}
          rows={months.map((m) => [monthLabel(m.month, "long"), money(m.income), money(m.expense), money(m.income - m.expense)])}
        />
      }
    >
      {empty ? (
        <EmptyChart>Income and spending will show here once you add transactions.</EmptyChart>
      ) : (
        <ColumnChart
          ariaLabel="Income and spending by month"
          labels={months.map((m) => monthLabel(m.month))}
          fullLabels={months.map((m) => monthLabel(m.month, "long"))}
          series={[
            { key: "income", ...INCOME, values: months.map((m) => m.income) },
            { key: "expense", ...SPENDING, values: months.map((m) => m.expense) },
          ]}
          formatValue={money}
          formatAxis={axis}
        />
      )}
    </ChartCard>
  );
}

export function SpendingPaceChart({
  from,
  days,
  current,
  previous: previousFull,
  currentLabel,
  previousLabel,
  money,
  axis,
}: {
  from: string;
  /** Length of the period in days; the x axis spans exactly this */
  days: number;
  current: number[];
  previous: number[];
  currentLabel: string;
  previousLabel: string;
  money: Fmt;
  axis: Fmt;
}) {
  const length = days;
  // Compare day for day; a longer previous period is cut at this period's length.
  const previous = previousFull.slice(0, days);
  const total = current[current.length - 1] ?? 0;
  const before = previous[Math.min(previous.length, current.length) - 1] ?? 0;
  const empty = total === 0 && (previous[previous.length - 1] ?? 0) === 0;
  const series = [
    { key: "previous", label: previousLabel, color: "var(--chart-muted)", values: previous },
    { key: "current", label: currentLabel, color: "var(--chart-1)", values: current, area: true },
  ];
  // Pick table rows: about one per week, plus the last day.
  const stepDays = Math.max(1, Math.round(length / 6));
  const rows: number[] = [];
  for (let i = stepDays - 1; i < length; i += stepDays) rows.push(i);
  if (rows[rows.length - 1] !== length - 1) rows.push(length - 1);

  return (
    <ChartCard
      title="Spending so far"
      subtitle={
        empty
          ? undefined
          : total === before
            ? `The same as at this point ${previousLabel.toLowerCase()}`
            : `${money(Math.abs(total - before))} ${total > before ? "more" : "less"} than at this point ${previousLabel.toLowerCase()}`
      }
      legend={[
        { label: currentLabel, color: "var(--chart-1)", shape: "line" },
        { label: previousLabel, color: "var(--chart-muted)", shape: "line" },
      ]}
      table={
        <DataTable
          head={["Day", currentLabel, previousLabel]}
          rows={rows.map((i) => [formatDay(addDaysIso(from, i)), i < current.length ? money(current[i]) : "–", i < previous.length ? money(previous[i]) : "–"])}
        />
      }
    >
      {empty ? (
        <EmptyChart>Your running total for the period will show here.</EmptyChart>
      ) : (
        <LineChart
          ariaLabel={`Running total of spending, ${currentLabel.toLowerCase()} against ${previousLabel.toLowerCase()}`}
          length={length}
          series={series}
          xLabel={(i) => formatDay(addDaysIso(from, i))}
          formatValue={money}
          formatAxis={axis}
        />
      )}
    </ChartCard>
  );
}

export function CategoryBreakdownCard({
  slices,
  total,
  money,
  categories,
}: {
  slices: CategorySlice[];
  total: number;
  money: Fmt;
  categories?: Map<string, Pick<Category, "name" | "color">>;
}) {
  const items = slices.map((s) => ({
    key: s.categoryId ?? "other",
    label: s.name,
    value: s.amount,
    share: s.share,
    color: s.categoryId ? categoryColor(categories?.get(s.categoryId) ?? { name: s.name }) : "var(--chart-muted)",
  }));
  return (
    <ChartCard title="Where the money went" subtitle={total ? `${money(total)} across ${slices.length} group${slices.length === 1 ? "" : "s"}` : undefined}>
      {slices.length === 0 ? (
        <EmptyChart>Spending by category will show here.</EmptyChart>
      ) : (
        <>
          {/* Every category as one segment of the whole; the list below names each one */}
          <div aria-hidden className="flex h-9 gap-1">
            {items.map((i) => (
              <span key={i.key} className="h-full min-w-1.5 rounded-lg first:rounded-l-xl last:rounded-r-xl" style={{ flexGrow: i.share, flexBasis: 0, background: i.color }} />
            ))}
          </div>
          <BarList items={items} formatValue={money} />
        </>
      )}
    </ChartCard>
  );
}

function EmptyChart({ children }: { children: React.ReactNode }) {
  return (
    <div className="grid min-h-40 place-items-center rounded-xl border border-dashed px-6 text-center text-sm text-muted-foreground">
      {children}
    </div>
  );
}
