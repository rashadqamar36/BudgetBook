"use client";

import { Archive, ArchiveRestore, Check, Loader2, Plus, Trash2 } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { NativeSelect } from "@/components/ui/native-select";
import type { CategoryKind } from "@/domain/types";
import { ACCOUNT_COLORS } from "@/features/accounts/appearance";
import type { LiveLedger } from "@/features/ledger/use-ledger";
import { useMoney } from "@/features/profile/use-money";
import { Field, Input } from "@/features/quick-add/fields";
import { useQuickAdd } from "@/features/quick-add/store";
import { useSync } from "@/features/sync/sync-provider";
import { cn } from "@/lib/utils";
import { CATEGORY_ICONS } from "./appearance";
import { categoryUsage, prepareCategoryArchive, prepareCategoryDelete, prepareCategorySave } from "./prepare-category";

export const CATEGORY_KIND_LABELS: Record<CategoryKind, string> = { expense: "Spending", income: "Income" };

/** Add or edit a category, archive it, or delete one nothing uses. */
export function CategoryForm({ ledger, categoryId, kindHint, budgetMonth }: { ledger: LiveLedger; categoryId?: string; kindHint?: CategoryKind; budgetMonth?: string }) {
  const { write } = useSync();
  const closeSheet = useQuickAdd((s) => s.close);
  const openBudget = useQuickAdd((s) => s.openBudget);
  // Opened from the budget form: Cancel goes back to it, and a saved category comes back already chosen.
  const close = (newId?: string) => (budgetMonth ? openBudget(budgetMonth, undefined, newId) : closeSheet());
  const { today } = useMoney();
  const existing = categoryId ? ledger.categoriesById.get(categoryId) ?? null : null;

  const [kind, setKind] = useState<CategoryKind>(existing?.kind ?? kindHint ?? "expense");
  const [name, setName] = useState(existing?.name ?? "");
  const [parentId, setParentId] = useState(existing?.parent_id ?? "");
  const [icon, setIcon] = useState<string | null>(existing?.icon ?? null);
  const [color, setColor] = useState<string | null>(existing?.color ?? null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);

  const mains = ledger.categories
    .filter((c) => c.kind === kind && !c.deleted_at && !c.parent_id && c.id !== existing?.id && (!c.archived_at || c.id === existing?.parent_id))
    .sort((a, b) => a.sort_order - b.sort_order || a.name.localeCompare(b.name));
  const hasChildren = !!existing && ledger.categories.some((c) => c.parent_id === existing.id && !c.deleted_at);
  const used = existing ? categoryUsage(existing.id, ledger) : 0;

  const run = async (writes: Parameters<typeof write>[0][], message: string, savedId?: string) => {
    setSaving(true);
    try {
      for (const w of writes) await write(w);
      toast.success(message);
      close(savedId);
    } catch (e) {
      setErrors({ form: e instanceof Error ? `Could not save: ${e.message}` : "Could not save. Please try again." });
    } finally {
      setSaving(false);
    }
  };

  const submit = () => {
    const result = prepareCategorySave({ kind, name, parentId: parentId || null, icon, color }, existing, ledger);
    if (!result.ok) return setErrors(result.errors);
    setErrors({});
    if (!result.value.write) {
      close();
      return toast.success("Nothing changed");
    }
    void run([result.value.write], existing ? `${name.trim()} updated` : `${name.trim()} added`, existing ? undefined : result.value.id);
  };

  return (
    <form className="flex flex-col gap-4" noValidate onSubmit={(e) => { e.preventDefault(); submit(); }}>
      {!existing && !budgetMonth && (
        <div role="radiogroup" aria-label="Kind" className="grid grid-cols-2 gap-2">
          {(["expense", "income"] as const).map((k) => (
            <button key={k} type="button" role="radio" aria-checked={kind === k} onClick={() => { setKind(k); setParentId(""); }}
              className={cn("h-10 rounded-xl border text-sm font-medium text-muted-foreground", kind === k && "border-primary bg-primary text-primary-foreground")}>
              {CATEGORY_KIND_LABELS[k]}
            </button>
          ))}
        </div>
      )}
      <Field id="cat-name" label="Name" error={errors.name}>
        <Input id="cat-name" value={name} maxLength={60} placeholder={kind === "income" ? "e.g. Tuition" : "e.g. School fees"} onChange={(e) => setName(e.target.value)} aria-invalid={!!errors.name} />
      </Field>
      <Field id="cat-parent" label="Inside" error={errors.parentId} hint={hasChildren ? "Has subcategories, so it stays a main category." : "Optional. Subcategories add up into their main category on the dashboard."}>
        <NativeSelect id="cat-parent" value={parentId} disabled={hasChildren} onChange={(e) => setParentId(e.target.value)}>
          <option value="">Main category</option>
          {mains.map((c) => (
            <option key={c.id} value={c.id}>{c.name}</option>
          ))}
        </NativeSelect>
      </Field>

      <fieldset className="flex flex-col gap-2">
        <legend className="mb-1.5 text-sm font-medium">Icon</legend>
        <div className="flex flex-wrap gap-2">
          {Object.entries(CATEGORY_ICONS).map(([key, Icon]) => (
            <button key={key} type="button" onClick={() => setIcon(key)} aria-pressed={icon === key} aria-label={`Icon ${key.replace(/-/g, " ")}`}
              className={cn("grid size-10 place-items-center rounded-xl border text-muted-foreground", icon === key && "border-primary bg-accent text-accent-foreground")}>
              <Icon className="size-5" />
            </button>
          ))}
        </div>
      </fieldset>

      <fieldset className="flex flex-col gap-2">
        <legend className="mb-1.5 text-sm font-medium">Colour</legend>
        <div className="flex flex-wrap gap-2">
          <button type="button" onClick={() => setColor(null)} aria-pressed={color == null} aria-label="No colour"
            className={cn("grid size-9 place-items-center rounded-full border-2 border-dashed text-muted-foreground", color == null && "ring-2 ring-ring ring-offset-2 ring-offset-card")}>
            {color == null && <Check className="size-4" />}
          </button>
          {ACCOUNT_COLORS.map((c) => (
            <button key={c} type="button" onClick={() => setColor(c)} aria-pressed={color === c} aria-label={`Colour ${c}`}
              className={cn("grid size-9 place-items-center rounded-full text-white", color === c && "ring-2 ring-ring ring-offset-2 ring-offset-card")} style={{ background: c }}>
              {color === c && <Check className="size-4" />}
            </button>
          ))}
        </div>
      </fieldset>

      {errors.form && <p role="alert" className="rounded-xl bg-destructive/10 px-3 py-2 text-sm text-destructive">{errors.form}</p>}

      <div className="flex flex-col-reverse gap-2 pt-1 sm:flex-row sm:justify-end">
        <Button type="button" variant="outline" onClick={() => close()}>Cancel</Button>
        <Button type="submit" disabled={saving}>
          {saving && <Loader2 className="animate-spin" />} {existing ? "Save changes" : "Add category"}
        </Button>
      </div>

      {existing && (
        <div className="flex flex-col gap-2 border-t pt-4">
          <p className="text-xs text-muted-foreground">
            {used ? `Used by ${used} transaction${used === 1 ? "" : "s"}.` : "Not used by any transaction yet."}
          </p>
          <div className="flex flex-wrap gap-2">
            {!existing.system_key && (
              <Button type="button" variant="outline" size="sm" disabled={saving}
                onClick={() => {
                  const r = prepareCategoryArchive(existing, !existing.archived_at, ledger, today);
                  if (!r.ok) return setErrors(r.errors);
                  void run(r.value.writes, existing.archived_at ? `${existing.name} restored` : `${existing.name} archived`);
                }}>
                {existing.archived_at ? <><ArchiveRestore /> Restore</> : <><Archive /> Archive</>}
              </Button>
            )}
            {!existing.is_system && !confirmDelete && (
              <Button type="button" variant="outline" size="sm" disabled={saving}
                onClick={() => {
                  const r = prepareCategoryDelete(existing, ledger);
                  if (!r.ok) return setErrors(r.errors);
                  setConfirmDelete(true);
                }}>
                <Trash2 /> Delete
              </Button>
            )}
          </div>
          {confirmDelete && (
            <div role="alertdialog" aria-label="Delete category" className="flex flex-col gap-2 rounded-xl border border-destructive/40 p-3">
              <p className="text-sm">Delete {existing.name}? This cannot be undone.</p>
              <div className="flex gap-2">
                <Button type="button" size="sm" variant="destructive" disabled={saving}
                  onClick={() => {
                    const r = prepareCategoryDelete(existing, ledger);
                    if (!r.ok) return setErrors(r.errors);
                    void run([r.value.write], `${existing.name} deleted`);
                  }}>
                  Delete category
                </Button>
                <Button type="button" size="sm" variant="outline" onClick={() => setConfirmDelete(false)}>Keep it</Button>
              </div>
            </div>
          )}
          <p className="text-xs text-muted-foreground">Archived categories disappear from forms but stay on old transactions.</p>
        </div>
      )}
    </form>
  );
}

/** "New category" right inside a transaction form, so the person never loses what they typed. */
export function NewCategoryInline({ ledger, kind, onCreated }: { ledger: LiveLedger; kind: CategoryKind; onCreated: (id: string) => void }) {
  const { write } = useSync();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  if (!open) {
    return (
      <button type="button" onClick={() => setOpen(true)} className="flex items-center gap-1 self-start text-sm font-medium text-primary">
        <Plus className="size-4" /> New category
      </button>
    );
  }
  const add = async () => {
    const r = prepareCategorySave({ kind, name }, null, ledger);
    if (!r.ok) return setError(r.errors.name ?? Object.values(r.errors)[0]);
    setSaving(true);
    try {
      await write(r.value.write!);
      onCreated(r.value.id);
      setOpen(false);
      setName("");
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not add the category.");
    } finally {
      setSaving(false);
    }
  };
  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex gap-2">
        <Input aria-label="New category name" value={name} maxLength={60} autoFocus placeholder="Category name"
          onChange={(e) => setName(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); void add(); } }} />
        <Button type="button" size="sm" className="h-10" disabled={saving} onClick={() => void add()}>Add</Button>
        <Button type="button" size="sm" variant="ghost" className="h-10" onClick={() => { setOpen(false); setError(null); }}>Cancel</Button>
      </div>
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
    </div>
  );
}
