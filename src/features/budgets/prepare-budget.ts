/**
 * Validated writes for monthly budgets. Pure functions, unit tested. The rules
 * follow the budgets table: one budget per spending category per month, a positive
 * amount, and an alert level from 1% to 100%.
 */
import type { LocalWrite } from "@/data/local/mutations";
import { newId } from "@/domain/ids";
import { MAX_AMOUNT } from "@/domain/money";
import { monthKey, monthStart } from "@/domain/periods";
import type { Budget, Category } from "@/domain/types";
import type { Result } from "@/features/quick-add/prepare";

export const DEFAULT_ALERT_PCT = 80;

export interface BudgetInput {
  categoryId: string;
  /** YYYY-MM */
  month: string;
  /** Minor units, or null when the field is empty or not a number */
  amount: number | null;
  alertAtPct: number;
}

/** Spending categories a new budget can use this month. */
export function budgetableCategories(categories: Category[], budgets: Budget[], month: string, keep?: string): Category[] {
  const taken = new Set(budgets.filter((b) => !b.deleted_at && monthKey(b.month) === month).map((b) => b.category_id));
  return categories.filter((c) => c.kind === "expense" && !c.deleted_at && !c.archived_at && (c.id === keep || !taken.has(c.id)));
}

export function prepareBudgetSave(input: BudgetInput, existing: Budget | null, budgets: Budget[], categories: Category[]): Result<{ id: string; write: LocalWrite | null }> {
  const errors: Record<string, string> = {};
  const category = categories.find((c) => c.id === input.categoryId);
  if (!input.categoryId) errors.categoryId = "Choose a spending category.";
  else if (!category || category.deleted_at) errors.categoryId = "That category no longer exists.";
  else if (category.kind !== "expense") errors.categoryId = "Budgets are for spending categories.";
  else if (category.archived_at && category.id !== existing?.category_id) errors.categoryId = "That category is archived. Restore it first.";
  else if (budgets.some((b) => !b.deleted_at && b.id !== existing?.id && b.category_id === input.categoryId && monthKey(b.month) === input.month)) {
    errors.categoryId = `${category.name} already has a budget this month. Edit that one instead.`;
  }
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(input.month)) errors.month = "Choose a month.";
  if (input.amount == null) errors.amount = "Enter the amount for the month, for example 25,000.";
  else if (input.amount <= 0) errors.amount = "The budget must be more than zero.";
  else if (input.amount > MAX_AMOUNT) errors.amount = "That amount is too large.";
  if (!Number.isInteger(input.alertAtPct) || input.alertAtPct < 1 || input.alertAtPct > 100) errors.alertAtPct = "Choose an alert level from 1% to 100%.";
  if (Object.keys(errors).length) return { ok: false, errors };

  const fields: Record<string, unknown> = {
    category_id: input.categoryId,
    month: monthStart(input.month),
    amount: input.amount!,
    alert_at_pct: input.alertAtPct,
  };
  if (!existing) {
    const id = newId();
    return { ok: true, value: { id, write: { entity: "budgets", id, op: "upsert", data: fields } } };
  }
  const current = existing as unknown as Record<string, unknown>;
  const data = Object.fromEntries(Object.entries(fields).filter(([k, v]) => current[k] !== v));
  return { ok: true, value: { id: existing.id, write: Object.keys(data).length ? { entity: "budgets", id: existing.id, op: "upsert", data } : null } };
}

export function prepareBudgetDelete(budget: Budget): LocalWrite {
  return { entity: "budgets", id: budget.id, op: "delete" };
}

/**
 * Start a month from another month's budgets. Categories that already have a budget
 * in the target month, and archived or deleted categories, are left out.
 */
export function prepareBudgetCopy(fromMonth: string, toMonth: string, budgets: Budget[], categories: Category[]): LocalWrite[] {
  const usable = new Set(categories.filter((c) => c.kind === "expense" && !c.deleted_at && !c.archived_at).map((c) => c.id));
  const taken = new Set(budgets.filter((b) => !b.deleted_at && monthKey(b.month) === toMonth).map((b) => b.category_id));
  return budgets
    .filter((b) => !b.deleted_at && monthKey(b.month) === fromMonth && usable.has(b.category_id) && !taken.has(b.category_id))
    .map((b) => {
      const id = newId();
      return { entity: "budgets" as const, id, op: "upsert" as const, data: { category_id: b.category_id, month: monthStart(toMonth), amount: b.amount, alert_at_pct: b.alert_at_pct } };
    });
}

/** The most recent month before `month` that has budgets, to offer copying from. */
export function previousBudgetMonth(month: string, budgets: Budget[]): string | null {
  let best: string | null = null;
  for (const b of budgets) {
    if (b.deleted_at) continue;
    const m = monthKey(b.month);
    if (m < month && (!best || m > best)) best = m;
  }
  return best;
}
