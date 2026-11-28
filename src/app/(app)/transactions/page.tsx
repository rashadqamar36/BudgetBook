"use client";

import { RecentActivity } from "@/features/dashboard/lists";
import { useEntrySummaries } from "@/features/ledger/use-entry-summaries";
import { useLedger } from "@/features/ledger/use-ledger";
import { useMoney } from "@/features/profile/use-money";

/** Interim history list. Search, filters, editing and CSV import arrive in Phase 5. */
export default function TransactionsPage() {
  const ledger = useLedger();
  const items = useEntrySummaries(ledger, 300);
  const { today, money } = useMoney();
  if (!items) return null;
  return (
    <div className="flex flex-col gap-3">
      <RecentActivity items={items} today={today} money={money} title="All transactions" showAll={false} />
      <p className="text-center text-xs text-muted-foreground">Search, filters, editing and CSV import arrive in Phase 5.</p>
    </div>
  );
}
