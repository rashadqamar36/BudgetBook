"use client";

import { Plus } from "lucide-react";
import { Sheet, SheetContent } from "@/components/ui/sheet";
import { useLedger } from "@/features/ledger/use-ledger";
import { cn } from "@/lib/utils";
import { AccountForm } from "@/features/accounts/account-form";
import { AdjustForm } from "@/features/accounts/adjust-form";
import { CategoryForm } from "@/features/categories/category-form";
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
  const title = !view
    ? ""
    : view.kind === "entry"
      ? view.editId ? "Edit transaction" : view.copyOf ? "Duplicate transaction" : "Quick add"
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
            if (view.kind !== "entry" || view.editId) e.preventDefault();
          }}
        >
          {!ledger ? null : view.kind === "account" ? (
            <AccountForm key={openCount} ledger={ledger} accountId={view.accountId} />
          ) : view.kind === "adjust" ? (
            <AdjustForm key={openCount} ledger={ledger} accountId={view.accountId} />
          ) : view.kind === "details" ? (
            <EntryDetails key={openCount} ledger={ledger} entryId={view.entryId} />
          ) : view.kind === "category" ? (
            <CategoryForm key={openCount} ledger={ledger} categoryId={view.categoryId} kindHint={view.kindHint} />
          ) : (
            <EntryForm key={openCount} ledger={ledger} type={view.type} preset={view.preset} editId={view.editId} copyOf={view.copyOf} />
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
        className="flex h-11 items-center justify-center gap-2 rounded-xl bg-primary px-4 text-sm font-semibold text-primary-foreground shadow-sm transition hover:bg-primary/90 active:scale-[0.98]"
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
        "fixed right-[max(1rem,env(safe-area-inset-right))] z-30 grid size-14 place-items-center rounded-full bg-primary text-primary-foreground shadow-lg shadow-primary/30 transition active:scale-95 md:hidden",
        "bottom-[calc(4rem+env(safe-area-inset-bottom)+1rem)]",
      )}
    >
      <Plus className="size-7" strokeWidth={2.4} />
    </button>
  );
}
