import { describe, expect, it } from "vitest";
import { budgetMonth, budgetStatus, crossedBudgets, monthProgress } from "../budgets";
import type { LivePosting } from "../reports";
import type { Budget, Category } from "../types";

const base = { user_id: "u", version: 1, created_at: "", updated_at: "", deleted_at: null, change_seq: 1 };
const cat = (id: string, x: Partial<Category> = {}): Category => ({
  ...base, id, kind: "expense", name: id, parent_id: null, icon: null, color: null, is_system: false, system_key: null, archived_at: null, sort_order: 0, ...x,
});
const budget = (id: string, category_id: string, amount: number, x: Partial<Budget> = {}): Budget => ({ ...base, id, category_id, month: "2026-11-01", amount, alert_at_pct: 80, ...x });
let n = 0;
const spend = (category_id: string, amount: number, occurred_on = "2026-11-10", currency = "PKR"): LivePosting => ({
  id: `p${++n}`, entry_id: `e${n}`, category_id, account_id: null, amount, currency, occurred_on, type: "expense",
} as LivePosting);

const categories = [cat("food", { sort_order: 1 }), cat("eating", { parent_id: "food" }), cat("fuel", { sort_order: 2 }), cat("salary", { kind: "income" }), cat("rent", { sort_order: 3 })];

describe("budgetMonth", () => {
  it("shows allocated, spent, remaining and percent used, with subcategories adding up into their main category", () => {
    const m = budgetMonth("2026-11", [budget("b1", "food", 2_000_000), budget("b2", "fuel", 1_000_000)], categories,
      [spend("food", 500_000), spend("eating", 1_200_000), spend("fuel", 1_100_000), spend("food", 999_999, "2026-10-31")], "PKR");
    const food = m.rows.find((r) => r.category.id === "food")!;
    expect(food).toMatchObject({ allocated: 2_000_000, spent: 1_700_000, remaining: 300_000, percent: 85, status: "near" });
    expect(m.rows.find((r) => r.category.id === "fuel")).toMatchObject({ spent: 1_100_000, remaining: -100_000, percent: 110, status: "over" });
    expect(m).toMatchObject({ allocated: 3_000_000, spent: 2_800_000, remaining: 200_000, over: 1, near: 1 });
  });

  it("a subcategory budget inside a budgeted main category is not counted twice", () => {
    const m = budgetMonth("2026-11", [budget("b1", "food", 2_000_000), budget("b3", "eating", 500_000)], categories, [spend("eating", 600_000)], "PKR");
    expect(m.rows.map((r) => [r.category.id, r.nested])).toEqual([["food", false], ["eating", true]]);
    expect(m.allocated).toBe(2_000_000);
    expect(m.spent).toBe(600_000);
    expect(m.rows[1].status).toBe("over");
  });

  it("refunds lower spending; income, other currencies and deleted budgets are ignored", () => {
    const m = budgetMonth("2026-11", [budget("b1", "food", 1_000_000), budget("gone", "fuel", 5, { deleted_at: "x" })], categories,
      [spend("food", 400_000), spend("food", -100_000), spend("salary", -9_000_000), spend("food", 777, "2026-11-02", "USD")], "PKR");
    expect(m.rows).toHaveLength(1);
    expect(m.rows[0]).toMatchObject({ spent: 300_000, percent: 30, status: "ok" });
  });

  it("reports spending that has no budget", () => {
    const m = budgetMonth("2026-11", [budget("b3", "eating", 500_000)], categories, [spend("eating", 100_000), spend("food", 200_000), spend("rent", 50_000)], "PKR");
    expect(m.unbudgeted).toBe(250_000);
  });

  it("percent rounds down so a budget reads 100% only when it is used up", () => {
    const m = budgetMonth("2026-11", [budget("b1", "food", 1_000)], categories, [spend("food", 999)], "PKR");
    expect(m.rows[0].percent).toBe(99);
    expect(budgetStatus(1_000, 1_000, 80)).toBe("near");
    expect(budgetStatus(1_001, 1_000, 100)).toBe("over");
    expect(budgetStatus(799, 1_000, 80)).toBe("ok");
  });
});

describe("crossedBudgets", () => {
  it("names the budgets a new expense pushed to the alert level or over", () => {
    const budgets = [budget("b1", "food", 1_000_000), budget("b2", "fuel", 1_000_000)];
    const before = budgetMonth("2026-11", budgets, categories, [spend("food", 700_000), spend("fuel", 900_000)], "PKR");
    const after = budgetMonth("2026-11", budgets, categories, [spend("food", 700_000), spend("fuel", 900_000), spend("eating", 150_000), spend("fuel", 200_000)], "PKR");
    expect(crossedBudgets(before, after)).toEqual([
      { categoryName: "food", status: "near", percent: 85, remaining: 150_000 },
      { categoryName: "fuel", status: "over", percent: 110, remaining: -100_000 },
    ]);
    expect(crossedBudgets(after, after)).toEqual([]);
  });
});

it("monthProgress", () => {
  expect(monthProgress("2026-11", "2026-11-15")).toBe(0.5);
  expect(monthProgress("2026-11", "2026-12-01")).toBe(1);
  expect(monthProgress("2026-12", "2026-11-30")).toBe(0);
});
