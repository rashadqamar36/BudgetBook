"use client";

import { useMemo } from "react";
import { accountBalances, visibleAccounts } from "@/domain/reports";
import { AccountsOverview } from "@/features/dashboard/lists";
import { useLedger } from "@/features/ledger/use-ledger";
import { useMoney } from "@/features/profile/use-money";

/** Interim accounts list with live balances. Editing, archiving, loans and statements arrive in Phase 4. */
export default function AccountsPage() {
  const ledger = useLedger();
  const { today, currency, money } = useMoney();
  const data = useMemo(
    () =>
      ledger && {
        accounts: visibleAccounts(ledger.accounts),
        balances: accountBalances(ledger.live, today),
        cards: new Map((ledger.cards ?? []).filter((c) => !c.deleted_at).map((c) => [c.id, c])),
      },
    [ledger, today],
  );
  if (!data) return null;
  return (
    <div className="flex flex-col gap-3">
      <AccountsOverview accounts={data.accounts} balances={data.balances} cards={data.cards} currency={currency} money={money} />
      <p className="text-center text-xs text-muted-foreground">Editing, archiving, loans and card statements arrive in Phase 4.</p>
    </div>
  );
}
