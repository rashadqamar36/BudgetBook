"use client";

import { Plus } from "lucide-react";
import { Sheet, SheetContent } from "@/components/ui/sheet";
import { useLedger } from "@/features/ledger/use-ledger";
import { cn } from "@/lib/utils";
import { AccountForm } from "@/features/accounts/account-form";
import { AdjustForm } from "@/features/accounts/adjust-form";
import { BudgetForm } from "@/features/budgets/budget-form";
import { CategoryForm } from "@/features/categories/category-form";
import { RuleForm } from "@/features/recurring/rule-form";
import { EntryDetails } from "@/features/transactions/entry-details";
import { EntryForm } from "./entry-form";
import { useQuickAdd } from "./store";

/** The Quick Add sheet, mounted once in the app shell and opened from anywhere. */
export function QuickAddSheet() {
  const view = useQuickAdd((s) => s.view);
  const openCount = useQuickAdd((s) => s.openCount);
  const close = useQuickAdd((s) => s.close);
  const ledger = useLedger();
  const editing = view?.kind === "account" && view.accountId ? ledger?.accountsById.get(view.accountId) : undefined;
  const category = view?.kind === "category" && view.categoryId ? ledger?.categoriesById.get(view.categoryId) : undefined;
  const rule = view?.kind === "rule" && view.ruleId ? ledger?.rules?.find((r) => r.id === view.ruleId) : undefined;
  const title = !view
    ? ""
    : view.kind === "entry"
      ? view.editId ? "Edit transaction" : view.copyOf ? "Duplicate transaction" : view.occurrence ? "Record recurring" : "Quick add"
      : view.kind === "rule"
        ? rule ? `Edit ${rule.description ?? "recurring"}` : "Add recurring"
      : view.kind === "budget"
        ? view.budgetId ? "Edit budget" : "Set a budget"
      : view.kind === "details"
        ? "Transaction"
        : view.kind === "category"
          ? category ? `Edit ${category.name}` : "New category"
          : view.kind === "adjust"
            ? "Correct balance"
            : editing ? `Edit ${editing.name}` : "Add account";

  return (
    <Sheet open={view != null} onOpenChange={(open) => !open && close()}>
      {view && (
        <SheetContent
          title={title}
          description={view.kind === "account" && !editing ? "A bank account, cash wallet, other account or credit card." : undefined}
          onOpenAutoFocus={(e) => {
            // The amount field focuses itself; other views open without popping the keyboard.
            if ((view.kind !== "entry" && view.kind !== "budget" && !(view.kind === "rule" && !view.ruleId)) || (view.kind === "entry" && view.editId)) e.preventDefault();
          }}
        >
          {!ledger ? null : view.kind === "account" ? (
            <AccountForm key={openCount} ledger={ledger} accountId={view.accountId} />
          ) : view.kind === "adjust" ? (
            <AdjustForm key={openCount} ledger={ledger} accountId={view.accountId} />
          ) : view.kind === "details" ? (
            <EntryDetails key={openCount} ledger={ledger} entryId={view.entryId} />
          ) : view.kind === "category" ? (
            <CategoryForm key={openCount} ledger={ledger} categoryId={view.categoryId} kindHint={view.kindHint} budgetMonth={view.budgetMonth} />
          ) : view.kind === "rule" ? (
            <RuleForm key={openCount} ledger={ledger} ruleId={view.ruleId} />
          ) : view.kind === "budget" ? (
            <BudgetForm key={openCount} ledger={ledger} month={view.month} budgetId={view.budgetId} initialCategoryId={view.categoryId} />
          ) : (
            <EntryForm key={openCount} ledger={ledger} type={view.type} preset={view.preset} editId={view.editId} copyOf={view.copyOf} occurrence={view.occurrence} />
          )}
        </SheetContent>
      )}
    </Sheet>
  );
}

/** The always-visible Quick Add button. */
export function QuickAddButton({ variant }: { variant: "fab" | "sidebar" }) {
  const openEntry = useQuickAdd((s) => s.openEntry);
  if (variant === "sidebar") {
    return (
      <button
        type="button"
        onClick={() => openEntry()}
        className="flex h-12 items-center justify-center gap-2 rounded-full bg-hero px-4 text-sm font-semibold text-white shadow-lg shadow-primary/30 transition hover:brightness-110 active:scale-[0.98]"
      >
        <Plus className="size-5" /> Quick add
      </button>
    );
  }
  return (
    <button
      type="button"
      onClick={() => openEntry()}
      aria-label="Quick add"
      className={cn(
        "fixed right-[max(1.25rem,env(safe-area-inset-right))] z-30 grid size-14 place-items-center rounded-full bg-hero text-white shadow-xl shadow-primary/35 ring-4 ring-background transition active:scale-95 md:hidden",
        "bottom-[calc(max(0.75rem,env(safe-area-inset-bottom))+4rem+0.875rem)]",
      )}
    >
      <Plus className="size-7" strokeWidth={2.4} />
    </button>
  );
}
