/**
 * Monthly budgets: what was allocated, spent and is left for each budgeted spending
 * category, and when spending reaches the alert level or goes over. Pure functions
 * over the ledger, unit tested.
 *
 * Spending is the category lines of live entries (expenses and card purchases,
 * minus refunds), so transfers and card payments never count, and a card purchase
 * counts once, when it is made. A budget on a main category covers its
 * subcategories; totals use only the outermost budgets so nothing is counted twice.
 */
import { monthKey, type IsoDate } from "./periods";
import type { LivePosting } from "./reports";
import type { Budget, Category, EntryType, PostingInput } from "./types";

export type BudgetStatus = "ok" | "near" | "over";

export interface BudgetRow {
  budget: Budget;
  category: Category;
  /** Minor units */
  allocated: number;
  spent: number;
  /** Negative once over */
  remaining: number;
  /** Whole percent used, rounded down (so 99.6% never reads as 100%) */
  percent: number;
  status: BudgetStatus;
  /** A budget on a subcategory whose main category also has a budget this month */
  nested: boolean;
}

export interface BudgetMonth {
  month: string;
  rows: BudgetRow[];
  allocated: number;
  spent: number;
  remaining: number;
  percent: number;
  over: number;
  near: number;
  /** Spending this month in categories with no budget (outermost category view) */
  unbudgeted: number;
}

export function budgetStatus(spent: number, allocated: number, alertAtPct: number): BudgetStatus {
  if (spent > allocated) return "over";
  if (spent * 100 >= allocated * alertAtPct) return "near";
  return "ok";
}

function percentUsed(spent: number, allocated: number): number {
  return allocated > 0 ? Math.floor((Math.max(0, spent) * 100) / allocated) : 0;
}

/** Spending per category in a month, with subcategory spending added to its main category too. */
export function monthSpending(postings: LivePosting[], categories: Map<string, Pick<Category, "id" | "kind" | "parent_id">>, month: string, currency: string): Map<string, number> {
  const out = new Map<string, number>();
  for (const p of postings) {
    if (!p.category_id || p.currency !== currency || monthKey(p.occurred_on) !== month) continue;
    const cat = categories.get(p.category_id);
    if (!cat || cat.kind !== "expense") continue;
    out.set(cat.id, (out.get(cat.id) ?? 0) + p.amount);
    if (cat.parent_id) out.set(cat.parent_id, (out.get(cat.parent_id) ?? 0) + p.amount);
  }
  return out;
}

/** Every budget of a month with its progress, main categories first and each followed by its subcategories. */
export function budgetMonth(month: string, budgets: Budget[], categories: Category[], postings: LivePosting[], currency: string): BudgetMonth {
  const byId = new Map(categories.map((c) => [c.id, c]));
  const spending = monthSpending(postings, byId, month, currency);
  const live = budgets.filter((b) => !b.deleted_at && monthKey(b.month) === month && byId.has(b.category_id));
  const budgeted = new Set(live.map((b) => b.category_id));

  const rows: BudgetRow[] = live.map((budget) => {
    const category = byId.get(budget.category_id)!;
    const spent = Math.max(0, spending.get(category.id) ?? 0);
    return {
      budget,
      category,
      allocated: budget.amount,
      spent,
      remaining: budget.amount - spent,
      percent: percentUsed(spent, budget.amount),
      status: budgetStatus(spent, budget.amount, budget.alert_at_pct),
      nested: !!category.parent_id && budgeted.has(category.parent_id),
    };
  });
  const sortKey = (c: Category) => {
    const main = c.parent_id ? byId.get(c.parent_id) ?? c : c;
    return [main.sort_order ?? 0, main.name, c.parent_id ? 1 : 0, c.sort_order ?? 0, c.name] as const;
  };
  rows.sort((a, b) => {
    const ka = sortKey(a.category);
    const kb = sortKey(b.category);
    for (let i = 0; i < ka.length; i++) {
      if (ka[i] === kb[i]) continue;
      return typeof ka[i] === "number" ? (ka[i] as number) - (kb[i] as number) : String(ka[i]).localeCompare(String(kb[i]));
    }
    return 0;
  });

  const outer = rows.filter((r) => !r.nested);
  const allocated = outer.reduce((s, r) => s + r.allocated, 0);
  const spent = outer.reduce((s, r) => s + r.spent, 0);
  let unbudgeted = 0;
  for (const [id, amount] of spending) {
    const c = byId.get(id)!;
    if (c.parent_id) continue; // counted in its main category
    if (budgeted.has(id)) continue;
    // a main category with no budget: what its budgeted subcategories do not cover
    const covered = rows.filter((r) => r.category.parent_id === id).reduce((s, r) => s + r.spent, 0);
    unbudgeted += Math.max(0, amount - covered);
  }
  return {
    month,
    rows,
    allocated,
    spent,
    remaining: allocated - spent,
    percent: percentUsed(spent, allocated),
    over: rows.filter((r) => r.status === "over").length,
    near: rows.filter((r) => r.status === "near").length,
    unbudgeted,
  };
}

export interface BudgetAlert {
  categoryName: string;
  status: Exclude<BudgetStatus, "ok">;
  percent: number;
  remaining: number;
}

/** Budgets a change pushed past their alert level or over, for a toast after saving. */
export function crossedBudgets(before: BudgetMonth, after: BudgetMonth): BudgetAlert[] {
  const was = new Map(before.rows.map((r) => [r.budget.id, r.status]));
  const rank: Record<BudgetStatus, number> = { ok: 0, near: 1, over: 2 };
  return after.rows
    .filter((r) => r.status !== "ok" && rank[r.status] > rank[was.get(r.budget.id) ?? "ok"])
    .map((r) => ({ categoryName: r.category.name, status: r.status as BudgetAlert["status"], percent: r.percent, remaining: r.remaining }));
}

/** Live postings as they will be once an entry is saved with these lines (a new entry, or an edit). */
export function withEntry(live: LivePosting[], entryId: string, postings: PostingInput[], occurredOn: IsoDate, type: EntryType): LivePosting[] {
  return [
    ...live.filter((p) => p.entry_id !== entryId),
    ...postings.map((p) => ({ ...p, account_id: p.account_id ?? null, category_id: p.category_id ?? null, entry_id: entryId, occurred_on: occurredOn, type }) as LivePosting),
  ];
}

/** How far through the month a day is, for "on track" hints: 0 to 1. */
export function monthProgress(month: string, today: IsoDate): number {
  if (monthKey(today) < month) return 0;
  if (monthKey(today) > month) return 1;
  const [y, m] = month.split("-").map(Number);
  const days = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return Number(today.slice(8, 10)) / days;
}
