"use client";

import { Loader2, Plus, Trash2 } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { monthSpending } from "@/domain/budgets";
import { minorToInput, parseAmount } from "@/domain/money";
import { monthLabel } from "@/domain/periods";
import type { LiveLedger } from "@/features/ledger/use-ledger";
import { useMoney } from "@/features/profile/use-money";
import { AmountInput, CategorySelect, Field } from "@/features/quick-add/fields";
import { useQuickAdd } from "@/features/quick-add/store";
import { useSync } from "@/features/sync/sync-provider";
import { cn } from "@/lib/utils";
import { budgetableCategories, DEFAULT_ALERT_PCT, prepareBudgetDelete, prepareBudgetSave } from "./prepare-budget";

const ALERT_LEVELS = [50, 75, 80, 90, 100];

/** Set, change or remove one category's budget for a month. */
export function BudgetForm({ ledger, month, budgetId, initialCategoryId }: { ledger: LiveLedger; month: string; budgetId?: string; initialCategoryId?: string }) {
  const { write } = useSync();
  const close = useQuickAdd((s) => s.close);
  const newCategory = useQuickAdd((s) => s.newCategoryForBudget);
  const { format, money, currency } = useMoney();
  const budgets = ledger.budgets ?? [];
  const existing = budgetId ? budgets.find((b) => b.id === budgetId && !b.deleted_at) ?? null : null;

  const [categoryId, setCategoryId] = useState(existing?.category_id ?? initialCategoryId ?? "");
  const [amount, setAmount] = useState(existing ? minorToInput(existing.amount, format.decimals) : "");
  const [alertAt, setAlertAt] = useState(existing?.alert_at_pct ?? DEFAULT_ALERT_PCT);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);

  const options = budgetableCategories(ledger.categories, budgets, month, existing?.category_id).sort((a, b) => a.sort_order - b.sort_order || a.name.localeCompare(b.name));
  const spentSoFar = categoryId ? Math.max(0, monthSpending(ledger.live, ledger.categoriesById, month, currency).get(categoryId) ?? 0) : 0;
  const lastMonth = budgets.filter((b) => !b.deleted_at && b.category_id === categoryId && b.month < `${month}-01`).sort((a, b) => b.month.localeCompare(a.month))[0];

  const run = async (writes: Parameters<typeof write>[0][], message: string) => {
    setSaving(true);
    try {
      for (const w of writes) await write(w);
      toast.success(message);
      close();
    } catch (e) {
      setErrors({ form: e instanceof Error ? `Could not save: ${e.message}` : "Could not save. Please try again." });
    } finally {
      setSaving(false);
    }
  };

  const submit = () => {
    const result = prepareBudgetSave({ categoryId, month, amount: parseAmount(amount, format.decimals), alertAtPct: alertAt }, existing, budgets, ledger.categories);
    if (!result.ok) return setErrors(result.errors);
    setErrors({});
    if (!result.value.write) {
      close();
      return toast.success("Nothing changed");
    }
    const name = ledger.categoriesById.get(categoryId)?.name ?? "Budget";
    void run([result.value.write], existing ? `${name} budget updated` : `${name} budget set for ${monthLabel(month, "long")}`);
  };

  return (
    <form className="flex flex-col gap-4" noValidate onSubmit={(e) => { e.preventDefault(); submit(); }}>
      <Field id="budget-category" label="Spending category" error={errors.categoryId} hint="A main category's budget includes its subcategories.">
        {existing ? (
          <p className="flex h-11 items-center rounded-xl border bg-secondary/50 px-3 text-sm">{ledger.categoriesById.get(existing.category_id)?.name}</p>
        ) : (
          <div className="flex flex-col gap-2">
            <CategorySelect id="budget-category" categories={options} value={categoryId} onChange={setCategoryId} error={errors.categoryId} />
            <button type="button" onClick={() => newCategory(month)}
              className="flex items-center gap-1.5 self-start rounded-full px-1 text-sm font-medium text-primary hover:underline">
              <Plus className="size-4" /> New category
            </button>
          </div>
        )}
      </Field>

      <div className="flex flex-col gap-1.5">
        <p className="text-sm font-medium">Budget for {monthLabel(month, "long")}</p>
        <AmountInput id="budget-amount" value={amount} onChange={setAmount} error={errors.amount} symbol={format.symbol} autoFocus={!existing} />
        {categoryId && (
          <p className="text-xs text-muted-foreground">
            Spent so far: {money(spentSoFar)}
            {lastMonth && !existing ? ` · ${monthLabel(lastMonth.month.slice(0, 7), "long")} budget: ${money(lastMonth.amount)}` : ""}
          </p>
        )}
      </div>

      <fieldset className="flex flex-col gap-2">
        <legend className="mb-1.5 text-sm font-medium">Warn me at</legend>
        <div role="radiogroup" aria-label="Warn me at" className="grid grid-cols-5 gap-2">
          {ALERT_LEVELS.map((pct) => (
            <button key={pct} type="button" role="radio" aria-checked={alertAt === pct} onClick={() => setAlertAt(pct)}
              className={cn("h-10 rounded-xl border text-sm font-medium tabular-nums text-muted-foreground", alertAt === pct && "border-primary bg-primary text-primary-foreground")}>
              {pct}%
            </button>
          ))}
        </div>
        {errors.alertAtPct && <p role="alert" className="text-sm text-destructive">{errors.alertAtPct}</p>}
        <p className="text-xs text-muted-foreground">You see a warning, and get a reminder if they are on, once spending reaches this share.</p>
      </fieldset>

      {errors.form && <p role="alert" className="rounded-xl bg-destructive/10 px-3 py-2 text-sm text-destructive">{errors.form}</p>}

      <div className="flex flex-col-reverse gap-2 pt-1 sm:flex-row sm:justify-end">
        <Button type="button" variant="outline" onClick={close}>Cancel</Button>
        <Button type="submit" disabled={saving}>
          {saving && <Loader2 className="animate-spin" />} {existing ? "Save changes" : "Set budget"}
        </Button>
      </div>

      {existing && (
        <div className="flex flex-col gap-2 border-t pt-4">
          {!confirmDelete ? (
            <Button type="button" variant="outline" size="sm" className="self-start" disabled={saving} onClick={() => setConfirmDelete(true)}>
              <Trash2 /> Remove budget
            </Button>
          ) : (
            <div role="alertdialog" aria-label="Remove budget" className="flex flex-col gap-2 rounded-xl border border-destructive/40 p-3">
              <p className="text-sm">Remove this budget for {monthLabel(month, "long")}? Your transactions stay as they are.</p>
              <div className="flex gap-2">
                <Button type="button" size="sm" variant="destructive" disabled={saving}
                  onClick={() => void run([prepareBudgetDelete(existing)], "Budget removed")}>
                  Remove budget
                </Button>
                <Button type="button" size="sm" variant="outline" onClick={() => setConfirmDelete(false)}>Keep it</Button>
              </div>
            </div>
          )}
        </div>
      )}
    </form>
  );
}
