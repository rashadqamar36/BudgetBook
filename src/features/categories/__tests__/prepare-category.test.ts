import { describe, expect, it } from "vitest";
import type { Category, JournalEntry, Posting } from "@/domain/types";
import { categoryUsage, prepareCategoryArchive, prepareCategoryDelete, prepareCategorySave } from "../prepare-category";

const base = { user_id: "u", version: 1, created_at: "", updated_at: "", deleted_at: null, change_seq: 1 };
const cat = (id: string, kind: "income" | "expense", name: string, extra: Partial<Category> = {}): Category => ({
  ...base, id, kind, name, parent_id: null, icon: null, color: null, is_system: false, system_key: null, archived_at: null, sort_order: 1, ...extra,
});
const categories = [
  cat("food", "expense", "Food", { is_system: true, sort_order: 1 }),
  cat("dining", "expense", "Dining out", { parent_id: "food", sort_order: 5 }),
  cat("old", "expense", "Old stuff", { archived_at: "2026-01-01T00:00:00Z" }),
  cat("charges", "expense", "Bank Charges and Interest", { is_system: true, system_key: "card_charges" }),
  cat("salary", "income", "Salary", { is_system: true }),
  cat("spare", "expense", "Spare"),
];
const entry = (id: string, deleted = false) => ({ id, deleted_at: deleted ? "x" : null, status: "posted" }) as JournalEntry;
const ledger = {
  categories,
  entries: [entry("e1"), entry("e2", true)],
  postings: [
    { id: "p1", entry_id: "e1", category_id: "dining", amount: 100, currency: "PKR" },
    { id: "p2", entry_id: "e2", category_id: "spare", amount: 100, currency: "PKR" },
  ] as Posting[],
};

describe("prepareCategorySave", () => {
  it("creates a category at the end of its kind", () => {
    const r = prepareCategorySave({ kind: "expense", name: "  School fees ", icon: "book-open" }, null, ledger);
    expect(r.ok && r.value.write).toMatchObject({ entity: "categories", op: "upsert", data: { kind: "expense", name: "School fees", sort_order: 6, icon: "book-open", parent_id: null } });
  });

  it("rejects duplicate names per kind, archived ones included, but allows the same name in the other kind", () => {
    expect(prepareCategorySave({ kind: "expense", name: "food" }, null, ledger)).toMatchObject({ ok: false, errors: { name: expect.stringContaining("already") } });
    expect(prepareCategorySave({ kind: "expense", name: "OLD STUFF" }, null, ledger)).toMatchObject({ ok: false, errors: { name: expect.stringContaining("Restore") } });
    expect(prepareCategorySave({ kind: "income", name: "Food" }, null, ledger).ok).toBe(true);
    expect(prepareCategorySave({ kind: "expense", name: " " }, null, ledger).ok).toBe(false);
  });

  it("allows one level of subcategories of the same kind", () => {
    expect(prepareCategorySave({ kind: "expense", name: "Tea", parentId: "food" }, null, ledger).ok).toBe(true);
    expect(prepareCategorySave({ kind: "expense", name: "Tea", parentId: "dining" }, null, ledger)).toMatchObject({ ok: false, errors: { parentId: expect.any(String) } });
    expect(prepareCategorySave({ kind: "expense", name: "Tea", parentId: "salary" }, null, ledger).ok).toBe(false);
    // a category with subcategories stays a main category
    expect(prepareCategorySave({ kind: "expense", name: "Food", parentId: "spare" }, categories[0], ledger).ok).toBe(false);
  });

  it("an edit sends only what changed, and nothing when nothing did", () => {
    expect(prepareCategorySave({ kind: "expense", name: "Dining out", parentId: "food" }, categories[1], ledger)).toMatchObject({ ok: true, value: { write: null } });
    const r = prepareCategorySave({ kind: "expense", name: "Eating out", parentId: "food" }, categories[1], ledger);
    expect(r.ok && r.value.write).toEqual({ entity: "categories", id: "dining", op: "upsert", data: { name: "Eating out" } });
    expect(prepareCategorySave({ kind: "income", name: "Dining out" }, categories[1], ledger).ok).toBe(false);
  });
});

describe("archive and delete", () => {
  it("archiving a main category archives its subcategories; restoring a subcategory restores its parent", () => {
    const r = prepareCategoryArchive(categories[0], true, ledger, "2026-11-29");
    expect(r.ok && r.value.writes[0].data).toEqual({ archived_at: "2026-11-29T12:00:00.000Z" });
    expect(r.ok && r.value.writes.map((w) => w.id)).toEqual(["food", "dining"]);
    const archivedParent = [{ ...categories[0], archived_at: "x" }, { ...categories[1], archived_at: "x" }];
    const back = prepareCategoryArchive(archivedParent[1], false, { categories: archivedParent }, "2026-11-29");
    expect(back.ok && back.value.writes).toEqual([
      { entity: "categories", id: "food", op: "upsert", data: { archived_at: null } },
      { entity: "categories", id: "dining", op: "upsert", data: { archived_at: null } },
    ]);
    expect(prepareCategoryArchive(categories[3], true, ledger, "2026-11-29").ok).toBe(false);
  });

  it("only deletes custom categories nothing refers to", () => {
    expect(categoryUsage("dining", ledger)).toBe(1);
    expect(prepareCategoryDelete(categories[1], ledger)).toMatchObject({ ok: false, errors: { form: expect.stringContaining("1 transaction uses") } });
    expect(prepareCategoryDelete(categories[0], ledger).ok).toBe(false); // starter
    expect(prepareCategoryDelete(categories[5], ledger).ok).toBe(false); // a deleted entry still points at it
    expect(prepareCategoryDelete(categories[2], ledger)).toEqual({ ok: true, value: { write: { entity: "categories", id: "old", op: "delete" } } });
  });
});
