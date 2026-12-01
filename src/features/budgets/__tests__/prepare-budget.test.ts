import { describe, expect, it } from "vitest";
import type { Budget, Category } from "@/domain/types";
import { budgetableCategories, prepareBudgetCopy, prepareBudgetSave, previousBudgetMonth, type BudgetInput } from "../prepare-budget";

const base = { user_id: "u", version: 1, created_at: "", updated_at: "", deleted_at: null, change_seq: 1 };
const cat = (id: string, x: Partial<Category> = {}): Category => ({
  ...base, id, kind: "expense", name: id, parent_id: null, icon: null, color: null, is_system: false, system_key: null, archived_at: null, sort_order: 0, ...x,
});
const budget = (id: string, category_id: string, month: string, x: Partial<Budget> = {}): Budget => ({ ...base, id, category_id, month, amount: 1_000_000, alert_at_pct: 80, ...x });
const categories = [cat("food"), cat("fuel"), cat("old", { archived_at: "2026-10-01T12:00:00.000Z" }), cat("salary", { kind: "income" })];
const input: BudgetInput = { categoryId: "food", month: "2026-11", amount: 2_500_000, alertAtPct: 80 };

describe("prepareBudgetSave", () => {
  it("creates a budget for the first day of the month", () => {
    const r = prepareBudgetSave(input, null, [], categories);
    expect(r.ok && r.value.write).toMatchObject({ entity: "budgets", op: "upsert", data: { category_id: "food", month: "2026-11-01", amount: 2_500_000, alert_at_pct: 80 } });
  });

  it("one budget per category per month", () => {
    const existing = budget("b1", "food", "2026-11-01");
    const r = prepareBudgetSave(input, null, [existing], categories);
    expect(!r.ok && r.errors.categoryId).toBe("food already has a budget this month. Edit that one instead.");
    expect(prepareBudgetSave({ ...input, month: "2026-12" }, null, [existing], categories).ok).toBe(true);
    expect(prepareBudgetSave(input, null, [{ ...existing, deleted_at: "x" }], categories).ok).toBe(true);
  });

  it("checks the category, amount and alert level", () => {
    const bad = (x: Partial<typeof input>) => {
      const r = prepareBudgetSave({ ...input, ...x }, null, [], categories);
      return r.ok ? null : Object.keys(r.errors);
    };
    expect(bad({ categoryId: "salary" })).toEqual(["categoryId"]);
    expect(bad({ categoryId: "old" })).toEqual(["categoryId"]);
    expect(bad({ categoryId: "" })).toEqual(["categoryId"]);
    expect(bad({ amount: null })).toEqual(["amount"]);
    expect(bad({ amount: 0 })).toEqual(["amount"]);
    expect(bad({ alertAtPct: 0 })).toEqual(["alertAtPct"]);
    expect(bad({ alertAtPct: 101 })).toEqual(["alertAtPct"]);
    expect(bad({ month: "2026-13" })).toEqual(["month"]);
  });

  it("an edit sends only what changed, or nothing", () => {
    const existing = budget("b1", "food", "2026-11-01", { amount: 2_500_000 });
    const same = prepareBudgetSave(input, existing, [existing], categories);
    expect(same.ok && same.value.write).toBeNull();
    const more = prepareBudgetSave({ ...input, amount: 3_000_000 }, existing, [existing], categories);
    expect(more.ok && more.value.write).toEqual({ entity: "budgets", id: "b1", op: "upsert", data: { amount: 3_000_000 } });
  });
});

describe("copying budgets", () => {
  const budgets = [budget("a", "food", "2026-10-01"), budget("b", "fuel", "2026-10-01", { amount: 500_000 }), budget("c", "old", "2026-10-01"), budget("d", "food", "2026-11-01")];

  it("copies last month's budgets the new month does not have yet, skipping archived categories", () => {
    const writes = prepareBudgetCopy("2026-10", "2026-11", budgets, categories);
    expect(writes.map((w) => w.data)).toEqual([{ category_id: "fuel", month: "2026-11-01", amount: 500_000, alert_at_pct: 80 }]);
  });

  it("finds the latest earlier month with budgets", () => {
    expect(previousBudgetMonth("2026-12", budgets)).toBe("2026-11");
    expect(previousBudgetMonth("2026-10", budgets)).toBeNull();
  });

  it("offers only spending categories without a budget", () => {
    expect(budgetableCategories(categories, budgets, "2026-11").map((c) => c.id)).toEqual(["fuel"]);
    expect(budgetableCategories(categories, budgets, "2026-11", "food").map((c) => c.id)).toEqual(["food", "fuel"]);
  });
});
