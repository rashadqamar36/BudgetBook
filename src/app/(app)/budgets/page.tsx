"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Suspense } from "react";
import { BudgetsView } from "@/features/budgets/budgets-view";
import { useLedger } from "@/features/ledger/use-ledger";
import { RecurringView } from "@/features/recurring/recurring-view";
import { cn } from "@/lib/utils";

const TABS = [
  { key: "budgets", label: "Budgets" },
  { key: "recurring", label: "Recurring" },
] as const;

/** /budgets/ and /budgets/?tab=recurring (a query string, because the app is a static export). */
function BudgetsPage() {
  const ledger = useLedger();
  const params = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const tab = params.get("tab") === "recurring" ? "recurring" : "budgets";

  return (
    <div className="flex flex-col gap-4">
      <div role="tablist" aria-label="Budgets and recurring" className="grid grid-cols-2 gap-1 rounded-xl bg-secondary p-1">
        {TABS.map((t) => (
          <button key={t.key} type="button" role="tab" aria-selected={tab === t.key}
            onClick={() => router.replace(t.key === "budgets" ? pathname : `${pathname}?tab=${t.key}`, { scroll: false })}
            className={cn("h-9 rounded-lg text-sm font-medium text-muted-foreground transition-colors", tab === t.key && "bg-card text-foreground shadow-sm")}>
            {t.label}
          </button>
        ))}
      </div>
      {!ledger ? null : tab === "recurring" ? <RecurringView ledger={ledger} /> : <BudgetsView ledger={ledger} />}
    </div>
  );
}

export default function Page() {
  return (
    <Suspense>
      <BudgetsPage />
    </Suspense>
  );
}
