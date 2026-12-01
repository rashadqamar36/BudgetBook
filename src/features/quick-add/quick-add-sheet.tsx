"use client";

import { Plus } from "lucide-react";
import { Sheet, SheetContent } from "@/components/ui/sheet";
import { useLedger } from "@/features/ledger/use-ledger";
import { cn } from "@/lib/utils";
import { AccountForm } from "./account-form";
import { EntryForm } from "./entry-form";
import { useQuickAdd } from "./store";

/** The Quick Add sheet, mounted once in the app shell and opened from anywhere. */
export function QuickAddSheet() {
  const view = useQuickAdd((s) => s.view);
  const close = useQuickAdd((s) => s.close);
  const ledger = useLedger();

  return (
    <Sheet open={view != null} onOpenChange={(open) => !open && close()}>
      {view && (
        <SheetContent
          title={view.kind === "account" ? "Add account" : "Quick add"}
          description={view.kind === "account" ? "A bank account, cash or a credit card." : undefined}
          onOpenAutoFocus={(e) => {
            // Let the amount field take focus itself (and skip the keyboard pop-up on account forms).
            if (view.kind === "account") e.preventDefault();
          }}
        >
          {!ledger ? null : view.kind === "account" ? <AccountForm ledger={ledger} /> : <EntryForm ledger={ledger} type={view.type} />}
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
