"use client";

import { ArrowDownRight, ArrowUpRight, Banknote, CreditCard, Landmark, PiggyBank, TrendingDown, TrendingUp, type LucideIcon } from "lucide-react";
import Link from "next/link";
import { Meter } from "@/components/charts/bar-list";
import { Card } from "@/components/ui/card";
import type { BalanceSheet, BudgetUtilization, PeriodTotals } from "@/domain/reports";
import { cn } from "@/lib/utils";

type Fmt = (minor: number) => string;

export function NetWorthCard({ sheet, asOfLabel, money }: { sheet: BalanceSheet; asOfLabel: string; money: Fmt }) {
  return (
    <Card className="h-full gap-6 overflow-hidden bg-gradient-to-br from-card to-accent/40 md:flex-row md:flex-wrap md:items-end md:justify-between">
      <div>
        <p className="text-sm text-muted-foreground">Net worth · {asOfLabel}</p>
        <p data-testid="net-worth" className={cn("mt-1 text-3xl font-semibold tracking-tight tabular-nums md:text-4xl", sheet.netWorth < 0 && "text-destructive")}>
          {money(sheet.netWorth)}
        </p>
      </div>
      <dl className="grid grid-cols-2 gap-4 md:min-w-80 md:gap-8">
        <div>
          <dt className="text-xs text-muted-foreground">Total assets</dt>
          <dd data-testid="total-assets" className="mt-0.5 text-base font-semibold tabular-nums">{money(sheet.totalAssets)}</dd>
        </div>
        <div>
          <dt className="text-xs text-muted-foreground">Total liabilities</dt>
          <dd data-testid="total-liabilities" className="mt-0.5 text-base font-semibold tabular-nums">{money(sheet.totalLiabilities)}</dd>
        </div>
      </dl>
      {sheet.otherCurrencyAccounts > 0 && (
        <p className="text-xs text-muted-foreground md:basis-full">
          {sheet.otherCurrencyAccounts} account{sheet.otherCurrencyAccounts === 1 ? " is" : "s are"} in another currency and not included.
        </p>
      )}
    </Card>
  );
}

function Stat({
  icon: Icon,
  label,
  value,
  testId,
  note,
  className,
  children,
}: {
  icon: LucideIcon;
  label: string;
  value: string;
  testId?: string;
  note?: React.ReactNode;
  className?: string;
  children?: React.ReactNode;
}) {
  return (
    <Card className={cn("gap-3 p-4", className)}>
      <div className="flex items-center gap-2 text-sm text-muted-foreground">
        <Icon className="size-4 shrink-0" />
        <span className="truncate">{label}</span>
      </div>
      <p data-testid={testId} className="truncate text-xl font-semibold tracking-tight tabular-nums">{value}</p>
      {note && <div className="text-xs text-muted-foreground">{note}</div>}
      {children}
    </Card>
  );
}

export function BalanceStats({ sheet, money }: { sheet: BalanceSheet; money: Fmt }) {
  return (
    <>
      <Stat icon={Landmark} label="Bank balance" value={money(sheet.bank)} testId="bank-balance" />
      <Stat icon={Banknote} label="Cash" value={money(sheet.cash)} testId="cash-balance" />
      <Stat icon={CreditCard} label="Card outstanding" value={money(sheet.cardOutstanding)} testId="card-outstanding" className="col-span-2 md:col-span-1" note={sheet.cardOutstanding < 0 ? "You have credit on your cards" : undefined} />
    </>
  );
}

/**
 * Change against the previous period. Up is good for income and savings, bad for
 * spending; the arrow and the words carry the meaning, colour only reinforces it.
 */
function Delta({ now, before, goodWhenUp, previousLabel }: { now: number; before: number; goodWhenUp: boolean; previousLabel: string }) {
  if (before === 0) return now === 0 ? null : <span>Nothing in {previousLabel}</span>;
  const change = (now - before) / Math.abs(before);
  const pct = Math.round(Math.abs(change) * 100);
  if (pct === 0) return <span>Same as {previousLabel}</span>;
  const up = change > 0;
  const good = up === goodWhenUp;
  const Icon = up ? ArrowUpRight : ArrowDownRight;
  return (
    <span className={cn("inline-flex items-center gap-1", good ? "text-success" : "text-destructive")}>
      <Icon className="size-3.5" />
      {pct}% {up ? "more" : "less"} than {previousLabel}
    </span>
  );
}

export function PeriodStats({
  totals,
  previous,
  previousLabel,
  money,
}: {
  totals: PeriodTotals;
  previous: PeriodTotals;
  previousLabel: string;
  money: Fmt;
}) {
  return (
    <>
      <Stat icon={TrendingUp} label="Income" value={money(totals.income)} testId="period-income"
        note={<Delta now={totals.income} before={previous.income} goodWhenUp previousLabel={previousLabel} />} />
      <Stat icon={TrendingDown} label="Spending" value={money(totals.expense)} testId="period-expense"
        note={<Delta now={totals.expense} before={previous.expense} goodWhenUp={false} previousLabel={previousLabel} />} />
      <Stat icon={PiggyBank} label="Saved" value={money(totals.savings)} testId="period-savings"
        note={totals.savingsRate == null ? "No income yet" : `${Math.round(totals.savingsRate * 100)}% of income`} />
    </>
  );
}

export function BudgetStat({ budget, money }: { budget: BudgetUtilization; money: Fmt }) {
  if (budget.ratio == null) {
    return (
      <Card className="gap-3 p-4">
        <div className="flex items-center gap-2 text-sm text-muted-foreground"><PiggyBank className="size-4" /> Budget used</div>
        <p className="text-sm text-muted-foreground">No budgets for this period yet.</p>
        <Link href="/budgets/" className="text-sm font-medium text-primary">Set a budget</Link>
      </Card>
    );
  }
  return (
    <Stat icon={PiggyBank} label="Budget used" value={`${Math.round(budget.ratio * 100)}%`} testId="budget-used"
      note={`${money(budget.spent)} of ${money(budget.budgeted)}${budget.overBudget ? ` · ${budget.overBudget} over` : ""}`}>
      <Meter ratio={budget.ratio} />
    </Stat>
  );
}
