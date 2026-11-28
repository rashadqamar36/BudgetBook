/**
 * Validated writes for custom income and expense categories. Pure functions,
 * unit tested. The rules follow the categories table: names are unique per kind
 * (archived ones included), one level of subcategories, and starter categories
 * are never deleted.
 */
import type { LocalWrite } from "@/data/local/mutations";
import { newId } from "@/domain/ids";
import { isLiveEntry } from "@/domain/reports";
import type { Budget, Category, CategoryKind, JournalEntry, Posting, RecurringRule } from "@/domain/types";
import type { IsoDate } from "@/domain/periods";
import { archiveStamp } from "@/features/accounts/prepare-account";
import type { Result } from "@/features/quick-add/prepare";
import { CATEGORY_ICONS } from "./appearance";

export interface CategoryInput {
  kind: CategoryKind;
  name: string;
  parentId?: string | null;
  icon?: string | null;
  color?: string | null;
}

export interface CategoryLedger {
  categories: Category[];
  entries: JournalEntry[];
  postings: Posting[];
  budgets?: Budget[];
  rules?: RecurringRule[];
}

/** How many live transactions use a category (not its subcategories). */
export function categoryUsage(categoryId: string, ledger: Pick<CategoryLedger, "entries" | "postings">): number {
  const live = new Set(ledger.entries.filter(isLiveEntry).map((e) => e.id));
  const used = new Set<string>();
  for (const p of ledger.postings) if (p.category_id === categoryId && live.has(p.entry_id)) used.add(p.entry_id);
  return used.size;
}

function validate(input: CategoryInput, existing: Category | null, ledger: CategoryLedger): Record<string, string> {
  const errors: Record<string, string> = {};
  const name = input.name.trim();
  const kind = existing?.kind ?? input.kind;
  if (!name) errors.name = "Give the category a name.";
  else if (name.length > 60) errors.name = "Keep the name under 60 characters.";
  else {
    const clash = ledger.categories.find((c) => c.id !== existing?.id && !c.deleted_at && c.kind === kind && c.name.trim().toLowerCase() === name.toLowerCase());
    if (clash) errors.name = clash.archived_at ? "An archived category has this name. Restore it instead." : "You already have a category with this name.";
  }
  if (existing && existing.kind !== input.kind) errors.kind = "A category cannot switch between income and spending.";
  if (input.parentId) {
    const parent = ledger.categories.find((c) => c.id === input.parentId);
    if (!parent || parent.deleted_at) errors.parentId = "Choose a main category.";
    else if (parent.id === existing?.id) errors.parentId = "A category cannot sit under itself.";
    else if (parent.kind !== kind) errors.parentId = "Choose a main category of the same kind.";
    else if (parent.parent_id) errors.parentId = "Subcategories go one level deep. Choose a main category.";
    else if (existing && ledger.categories.some((c) => c.parent_id === existing.id && !c.deleted_at)) {
      errors.parentId = "This category has its own subcategories, so it stays a main category.";
    }
  }
  if (input.icon && !CATEGORY_ICONS[input.icon]) errors.icon = "Choose an icon.";
  if (input.color && !/^#[0-9a-fA-F]{6}$/.test(input.color)) errors.color = "Choose a colour.";
  return errors;
}

/** Create (existing = null) or edit a category. Only changed fields are sent. The write is null when nothing changed. */
export function prepareCategorySave(input: CategoryInput, existing: Category | null, ledger: CategoryLedger): Result<{ id: string; write: LocalWrite | null }> {
  const errors = validate(input, existing, ledger);
  if (Object.keys(errors).length) return { ok: false, errors };
  const fields: Record<string, unknown> = {
    name: input.name.trim(),
    parent_id: input.parentId || null,
    icon: input.icon || null,
    color: input.color || null,
  };
  if (!existing) {
    const id = newId();
    const sort = ledger.categories.filter((c) => c.kind === input.kind).reduce((m, c) => Math.max(m, c.sort_order ?? 0), 0) + 1;
    return { ok: true, value: { id, write: { entity: "categories", id, op: "upsert", data: { ...fields, kind: input.kind, sort_order: sort, archived_at: null } } } };
  }
  const current = existing as unknown as Record<string, unknown>;
  const data = Object.fromEntries(Object.entries(fields).filter(([k, v]) => (current[k] ?? null) !== (v ?? null)));
  return { ok: true, value: { id: existing.id, write: Object.keys(data).length ? { entity: "categories", id: existing.id, op: "upsert", data } : null } };
}

/**
 * Archive hides a category from forms; its transactions keep it. Its
 * subcategories are archived with it, so nothing is left without a visible parent.
 */
export function prepareCategoryArchive(category: Category, archived: boolean, ledger: Pick<CategoryLedger, "categories">, today: IsoDate): Result<{ writes: LocalWrite[] }> {
  if (archived && category.system_key) return { ok: false, errors: { form: "This category is used by loans and card charges, so it stays available." } };
  // the person's own day, as for accounts: entries dated today stay valid
  const at = archived ? archiveStamp(today) : null;
  const ids = [category.id];
  if (archived) ids.push(...ledger.categories.filter((c) => c.parent_id === category.id && !c.deleted_at && !c.archived_at).map((c) => c.id));
  if (!archived && category.parent_id) {
    // restoring a subcategory brings back an archived parent too
    const parent = ledger.categories.find((c) => c.id === category.parent_id);
    if (parent?.archived_at) ids.unshift(parent.id);
  }
  return { ok: true, value: { writes: ids.map((id) => ({ entity: "categories" as const, id, op: "upsert" as const, data: { archived_at: at } })) } };
}

/** Delete only what nothing refers to; anything in use is archived instead, so history always adds up. */
export function prepareCategoryDelete(category: Category, ledger: CategoryLedger): Result<{ write: LocalWrite }> {
  if (category.is_system) return { ok: false, errors: { form: "Starter categories cannot be deleted. Archive it to hide it." } };
  const used = categoryUsage(category.id, ledger);
  if (used > 0) return { ok: false, errors: { form: `${used} transaction${used === 1 ? " uses" : "s use"} this category. Archive it instead.` } };
  // a deleted entry still points at it, and so must a restored one
  if (ledger.postings.some((p) => p.category_id === category.id)) return { ok: false, errors: { form: "Old transactions refer to this category. Archive it instead." } };
  if (ledger.categories.some((c) => c.parent_id === category.id && !c.deleted_at)) return { ok: false, errors: { form: "Move or delete its subcategories first." } };
  if ((ledger.budgets ?? []).some((b) => b.category_id === category.id && !b.deleted_at)) return { ok: false, errors: { form: "A budget uses this category. Archive it instead." } };
  if ((ledger.rules ?? []).some((r) => !r.deleted_at && (r.template?.postings ?? []).some((p) => p.category_id === category.id))) {
    return { ok: false, errors: { form: "A recurring transaction uses this category. Archive it instead." } };
  }
  return { ok: true, value: { write: { entity: "categories", id: category.id, op: "delete" } } };
}
