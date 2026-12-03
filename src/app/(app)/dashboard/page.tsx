"use client";

import { Plus, Wallet } from "lucide-react";
import { useMemo } from "react";
import { EmptyState } from "@/components/shared/empty-state";
import { Button } from "@/components/ui/button";
import { formatDay, monthLabel, monthKey, previousPeriod, resolvePeriod } from "@/domain/periods";
import {
  accountBalances,
  balanceSheet,
  budgetUtilization,
  categoryBreakdown,
  chartMonths,
  cumulativeSpending,
  monthlyTotals,
  periodTotals,
  upcomingBills,
  visibleAccounts,
} from "@/domain/reports";
import { useAuth } from "@/features/auth/auth-provider";
import { displayLogin } from "@/features/auth/validation";
import { CategoryBreakdownCard, IncomeVsSpendingChart, SpendingPaceChart } from "@/features/dashboard/charts";
import { AccountsOverview, RecentActivity, UpcomingBills } from "@/features/dashboard/lists";
import { PeriodFilter, usePeriod } from "@/features/dashboard/period-filter";
import { BalanceStats, BudgetStat, NetWorthCard, PeriodStats } from "@/features/dashboard/summary-cards";
import { useEntrySummaries } from "@/features/ledger/use-entry-summaries";
import { useLedger } from "@/features/ledger/use-ledger";
import { useMoney } from "@/features/profile/use-money";
import { useProfile } from "@/features/profile/use-profile";
import { useQuickAdd } from "@/features/quick-add/store";

function greeting(now = new Date()) {
  const h = now.getHours();
  return h < 12 ? "Good morning" : h < 17 ? "Good afternoon" : "Good evening";
}

export default function DashboardPage() {
  const { user } = useAuth();
  const { profile } = useProfile();
  const ledger = useLedger();
  const recent = useEntrySummaries(ledger, 8);
  const { currency, today, money, axis } = useMoney();
  const period = usePeriod(today);
  const openAccount = useQuickAdd((s) => s.openAccount);
  const name = profile?.display_name || displayLogin(user?.email).split("@")[0];

  const report = useMemo(() => {
    if (!ledger) return null;
    const range = resolvePeriod(period);
    const prevPeriod = previousPeriod(period);
    const prev = resolvePeriod(prevPeriod);
    const isCurrent = range.from <= today && today <= range.to;
    // Balances as they stood at the end of the period, never including future-dated entries.
    const asOf = range.to < today ? range.to : today;
    const balances = accountBalances(ledger.live, asOf);
    const accounts = visibleAccounts(ledger.accounts);


    // The running total stops at today while the period is still going.
    const paceTo = isCurrent ? today : range.to;
    const words =
      period.kind === "month"
        ? isCurrent
          ? { now: "this month", prev: "last month", nowCap: "This month", prevCap: "Last month" }
          : { now: `in ${monthLabel(monthKey(range.from))}`, prev: monthLabel(monthKey(prev.from), "long"), nowCap: monthLabel(monthKey(range.from), "long"), prevCap: monthLabel(monthKey(prev.from), "long") }
        : period.kind === "year"
          ? { now: `in ${period.year}`, prev: String(period.year - 1), nowCap: String(period.year), prevCap: String(period.year - 1) }
          : { now: "in this range", prev: "the period before", nowCap: "This range", prevCap: "Period before" };

    return {
      range,
      prev,
      asOf,
      words,
      accounts,
      balances,
      sheet: balanceSheet(ledger.accounts, balances, currency),
      totals: periodTotals(ledger.live, ledger.categories, range.from, range.to, currency),
      previousTotals: periodTotals(ledger.live, ledger.categories, prev.from, prev.to, currency),
      months: monthlyTotals(ledger.live, ledger.categories, chartMonths(range.from, range.to), currency),
      pace: cumulativeSpending(ledger.live, ledger.categories, range.from, paceTo, currency),
      pacePrev: cumulativeSpending(ledger.live, ledger.categories, prev.from, prev.to, currency),
      breakdown: categoryBreakdown(ledger.live, ledger.categories, range.from, range.to, currency),
      budget: budgetUtilization(ledger.live, ledger.categories, ledger.budgets ?? [], range.from, range.to, currency),
      bills: upcomingBills(ledger, ledger.live, today),
      cards: new Map((ledger.cards ?? []).filter((c) => !c.deleted_at).map((c) => [c.id, c])),
    };
  }, [ledger, period, today, currency]);

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-4">
        <h2 className="-mt-3 text-[15px] text-muted-foreground">
          {greeting()}, <span className="font-semibold text-foreground">{name}</span>
        </h2>
        <PeriodFilter today={today} />
      </div>

      {!report ? (
        <DashboardSkeleton />
      ) : report.accounts.length === 0 ? (
        <EmptyState icon={Wallet} title="Add your first account">
          <p>
            Start with the bank accounts, cash and cards you use. Your dashboard is calculated from your own transactions, so it
            fills in as you go.
          </p>
          <Button className="mt-4" onClick={() => openAccount()}>
            <Plus /> Add account
          </Button>
        </EmptyState>
      ) : (
        <>
          <section aria-label="Balances" className="grid grid-cols-2 gap-3 md:grid-cols-3 md:gap-4 [&>*]:min-w-0">
            <div className="col-span-2 md:col-span-3">
              <NetWorthCard sheet={report.sheet} money={money} asOfLabel={report.asOf === today ? "today" : `on ${formatDay(report.asOf, "long")}`} />
            </div>
            <BalanceStats sheet={report.sheet} money={money} />
          </section>

          <h3 className="-mb-2 text-xl font-bold tracking-tight">{report.words.nowCap}</h3>
          <section aria-label={`Income and spending ${report.words.now}`} className="grid grid-cols-2 gap-3 md:grid-cols-4 md:gap-4 [&>*]:min-w-0">
            <PeriodStats totals={report.totals} previous={report.previousTotals} previousLabel={report.words.prev} money={money} />
            <BudgetStat budget={report.budget} money={money} />
          </section>
          {report.totals.otherCurrencyLines > 0 && (
            <p className="-mt-3 text-xs text-muted-foreground">Some lines are in another currency and are not included in these totals.</p>
          )}

          <section aria-label="Charts" className="grid gap-4 lg:grid-cols-2 [&>*]:min-w-0">
            <IncomeVsSpendingChart months={report.months} money={money} axis={axis} />
            <SpendingPaceChart
              from={report.range.from}
              days={report.range.days}
              current={report.pace}
              previous={report.pacePrev}
              currentLabel={report.words.nowCap}
              previousLabel={report.words.prevCap}
              money={money}
              axis={axis}
            />
          </section>

          <section className="grid gap-4 lg:grid-cols-2 [&>*]:min-w-0">
            <div className="flex flex-col gap-4">
              <CategoryBreakdownCard slices={report.breakdown.slices} total={report.breakdown.total} money={money} categories={ledger?.categoriesById} />
              <UpcomingBills bills={report.bills} today={today} money={money} />
            </div>
            <div className="flex flex-col gap-4">
              <RecentActivity items={recent ?? []} today={today} money={money} />
              <AccountsOverview accounts={report.accounts} balances={report.balances} cards={report.cards} currency={currency} money={money} />
            </div>
          </section>
        </>
      )}
    </div>
  );
}

function DashboardSkeleton() {
  return (
    <div className="grid grid-cols-2 gap-3 md:grid-cols-4" aria-busy="true" aria-label="Loading">
      <div className="col-span-2 h-40 animate-pulse rounded-2xl bg-secondary" />
      {Array.from({ length: 6 }, (_, i) => (
        <div key={i} className="h-24 animate-pulse rounded-2xl bg-secondary" />
      ))}
    </div>
  );
}
