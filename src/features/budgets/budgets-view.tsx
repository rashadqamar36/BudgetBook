"use client";

import { AlertTriangle, ChevronLeft, ChevronRight, Copy, OctagonAlert, PiggyBank, Plus } from "lucide-react";
import { createElement, useMemo, useState } from "react";
import { toast } from "sonner";
import { Meter } from "@/components/charts/bar-list";
import { EmptyState } from "@/components/shared/empty-state";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { budgetMonth, monthProgress, type BudgetRow } from "@/domain/budgets";
import { monthKey, monthLabel, shiftMonth } from "@/domain/periods";
import { categoryIcon } from "@/features/categories/appearance";
import type { LiveLedger } from "@/features/ledger/use-ledger";
import { useMoney } from "@/features/profile/use-money";
import { useQuickAdd } from "@/features/quick-add/store";
import { useSync } from "@/features/sync/sync-provider";
import { cn } from "@/lib/utils";
import { prepareBudgetCopy, previousBudgetMonth } from "./prepare-budget";

function BudgetItem({ row, money, month }: { row: BudgetRow; money: (n: number) => string; month: string }) {
  const openBudget = useQuickAdd((s) => s.openBudget);
  const ratio = row.allocated > 0 ? row.spent / row.allocated : 0;
  return (
    <li>
      <button type="button" onClick={() => openBudget(month, row.budget.id)} data-testid="budget-row"
        className={cn("flex w-full flex-col gap-2.5 rounded-xl px-2 py-3 text-left hover:bg-accent/50", row.nested && "pl-8")}>
        <div className="flex items-center gap-3">
          <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-secondary text-secondary-foreground"
            style={row.category.color ? { background: row.category.color, color: "white" } : undefined}>
            {createElement(categoryIcon(row.category.icon), { className: "size-4" })}
          </span>
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-medium">{row.category.name}</p>
            <p className="text-xs text-muted-foreground tabular-nums">
              {money(row.spent)} of {money(row.allocated)}
            </p>
          </div>
          <div className="shrink-0 text-right">
            <p className={cn("text-sm font-semibold tabular-nums", row.status === "over" && "text-destructive")}>
              {row.remaining >= 0 ? money(row.remaining) : money(-row.remaining)}
            </p>
            <p className="text-xs text-muted-foreground">{row.remaining >= 0 ? "left" : "over"}</p>
          </div>
        </div>
        <Meter ratio={ratio} alertAt={row.budget.alert_at_pct / 100}
          labels={{ ok: `${row.percent}% used`, near: `${row.percent}% used, close to the limit`, over: `${row.percent}% used, over budget` }} />
      </button>
    </li>
  );
}

/** Monthly budgets per spending category: allocated, spent, remaining and percentage used. */
export function BudgetsView({ ledger }: { ledger: LiveLedger }) {
  const { today, money, currency } = useMoney();
  const { write } = useSync();
  const openBudget = useQuickAdd((s) => s.openBudget);
  const [month, setMonth] = useState(monthKey(today));
  const [copying, setCopying] = useState(false);
  const budgets = useMemo(() => ledger.budgets ?? [], [ledger.budgets]);

  const data = useMemo(() => budgetMonth(month, budgets, ledger.categories, ledger.live, currency), [month, budgets, ledger.categories, ledger.live, currency]);
  const previous = previousBudgetMonth(month, budgets);
  const copies = previous ? prepareBudgetCopy(previous, month, budgets, ledger.categories) : [];
  const progress = monthProgress(month, today);
  const isCurrent = month === monthKey(today);

  const copy = async () => {
    if (!previous) return;
    setCopying(true);
    try {
      for (const w of copies) await write(w);
      toast.success(`${copies.length} budget${copies.length === 1 ? "" : "s"} copied from ${monthLabel(previous, "long")}`);
    } catch (e) {
      toast.error(e instanceof Error ? `Could not copy: ${e.message}` : "Could not copy the budgets.");
    } finally {
      setCopying(false);
    }
  };

  const over = data.rows.filter((r) => r.status === "over");
  const near = data.rows.filter((r) => r.status === "near");

  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-center justify-between gap-2">
        <Button variant="ghost" size="icon" aria-label="Previous month" onClick={() => setMonth(shiftMonth(month, -1))}><ChevronLeft /></Button>
        <h2 className="text-base font-semibold" data-testid="budget-month">{monthLabel(month, "long")}</h2>
        <Button variant="ghost" size="icon" aria-label="Next month" onClick={() => setMonth(shiftMonth(month, 1))}><ChevronRight /></Button>
      </div>

      {data.rows.length === 0 ? (
        <EmptyState icon={PiggyBank} title={`No budgets for ${monthLabel(month, "long")}`}>
          <p>Set a monthly limit for the categories you want to watch. Spending on a card counts when you buy, not when you pay the bill.</p>
          <div className="mt-4 flex flex-wrap justify-center gap-2">
            <Button onClick={() => openBudget(month)}><Plus /> Set a budget</Button>
            {previous && copies.length > 0 && (
              <Button variant="outline" disabled={copying} onClick={() => void copy()}><Copy /> Use {monthLabel(previous, "long")}&apos;s budgets</Button>
            )}
          </div>
        </EmptyState>
      ) : (
        <>
          {(over.length > 0 || near.length > 0) && (
            <div role="status" className={cn("flex items-start gap-3 rounded-2xl border px-4 py-3 text-sm", over.length ? "border-destructive/40 bg-destructive/5" : "border-warning/50 bg-warning/10")} data-testid="budget-alert">
              {over.length ? <OctagonAlert className="mt-0.5 size-4 shrink-0 text-destructive" /> : <AlertTriangle className="mt-0.5 size-4 shrink-0" />}
              <p>
                {over.length > 0 && <><span className="font-medium">Over budget:</span> {over.map((r) => r.category.name).join(", ")}. </>}
                {near.length > 0 && <><span className="font-medium">Close to the limit:</span> {near.map((r) => `${r.category.name} (${r.percent}%)`).join(", ")}.</>}
              </p>
            </div>
          )}

          <Card className="gap-4">
            <div className="grid grid-cols-3 gap-2 text-center">
              <div className="min-w-0">
                <p className="text-xs text-muted-foreground">Allocated</p>
                <p className="truncate text-sm font-semibold tabular-nums" data-testid="budget-allocated">{money(data.allocated)}</p>
              </div>
              <div className="min-w-0">
                <p className="text-xs text-muted-foreground">Spent</p>
                <p className="truncate text-sm font-semibold tabular-nums" data-testid="budget-spent">{money(data.spent)}</p>
              </div>
              <div className="min-w-0">
                <p className="text-xs text-muted-foreground">{data.remaining >= 0 ? "Remaining" : "Over"}</p>
                <p className={cn("truncate text-sm font-semibold tabular-nums", data.remaining < 0 && "text-destructive")} data-testid="budget-remaining">{money(Math.abs(data.remaining))}</p>
              </div>
            </div>
            <Meter ratio={data.allocated ? data.spent / data.allocated : 0}
              labels={{ ok: `${data.percent}% used`, near: `${data.percent}% used, close to the limit`, over: `${data.percent}% used, over budget` }} />
            {isCurrent && <p className="-mt-2 text-xs text-muted-foreground">{Math.round(progress * 100)}% of the month has passed.</p>}
          </Card>

          <Card className="gap-1">
            <div className="flex items-center justify-between gap-2 pb-1">
              <h3 className="text-sm font-semibold">Categories</h3>
              <Button size="sm" variant="outline" onClick={() => openBudget(month)}><Plus /> Add</Button>
            </div>
            <ul className="-mx-2 flex flex-col divide-y" data-testid="budget-list">
              {data.rows.map((r) => <BudgetItem key={r.budget.id} row={r} money={money} month={month} />)}
            </ul>
            {data.unbudgeted > 0 && <p className="pt-2 text-xs text-muted-foreground">Spending in categories without a budget: {money(data.unbudgeted)}.</p>}
            {previous && copies.length > 0 && (
              <Button variant="ghost" size="sm" className="mt-1 self-start" disabled={copying} onClick={() => void copy()}>
                <Copy /> Add {copies.length} more from {monthLabel(previous, "long")}
              </Button>
            )}
          </Card>
          <p className="text-center text-xs text-muted-foreground">Transfers and card payments move your own money, so they never count against a budget.</p>
        </>
      )}
    </div>
  );
}
