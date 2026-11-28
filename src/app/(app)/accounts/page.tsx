"use client";

import { Archive, ChevronDown, Plus, Wallet } from "lucide-react";
import { useMemo } from "react";
import { EmptyState } from "@/components/shared/empty-state";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { accountBalances, displayBalance, visibleAccounts } from "@/domain/reports";
import type { Account } from "@/domain/types";
import { AccountRow } from "@/features/accounts/account-row";
import { useLedger } from "@/features/ledger/use-ledger";
import { useMoney } from "@/features/profile/use-money";
import { useQuickAdd } from "@/features/quick-add/store";

function bySortOrder(a: Account, b: Account) {
  return a.sort_order - b.sort_order || a.name.localeCompare(b.name);
}

export default function AccountsPage() {
  const ledger = useLedger();
  const { today, currency, money } = useMoney();
  const openAccount = useQuickAdd((s) => s.openAccount);

  const data = useMemo(() => {
    if (!ledger) return null;
    const balances = accountBalances(ledger.live, today);
    const all = visibleAccounts(ledger.accounts).sort(bySortOrder);
    const active = all.filter((a) => !a.archived_at);
    const money_ = active.filter((a) => a.kind !== "credit_card");
    const cards = active.filter((a) => a.kind === "credit_card");
    const total = (list: Account[]) => list.filter((a) => a.currency === currency).reduce((s, a) => s + displayBalance(a, balances.get(a.id) ?? 0), 0);
    const cardDetails = new Map((ledger.cards ?? []).filter((c) => !c.deleted_at).map((c) => [c.id, c]));
    const limits = cards.reduce((s, a) => s + (cardDetails.get(a.id)?.credit_limit ?? 0), 0);
    return {
      balances,
      money: money_,
      cards,
      archived: all.filter((a) => a.archived_at),
      cardDetails,
      moneyTotal: total(money_),
      owed: total(cards),
      limits,
    };
  }, [ledger, today, currency]);

  if (!data) return null;
  const row = (a: Account) => (
    <AccountRow key={a.id} account={a} signedBalance={data.balances.get(a.id) ?? 0} card={data.cardDetails.get(a.id)} baseCurrency={currency} money={money} />
  );

  if (data.money.length + data.cards.length + data.archived.length === 0) {
    return (
      <EmptyState icon={Wallet} title="No accounts yet">
        <p>Add your bank accounts, cash wallets, mobile wallets and credit cards. Balances are calculated from your transactions.</p>
        <Button className="mt-4" onClick={() => openAccount()}>
          <Plus /> Add account
        </Button>
      </EmptyState>
    );
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-center justify-between gap-3">
        <p className="text-sm text-muted-foreground">
          {data.money.length + data.cards.length} account{data.money.length + data.cards.length === 1 ? "" : "s"}
        </p>
        <Button size="sm" onClick={() => openAccount()}>
          <Plus /> Add account
        </Button>
      </div>

      {data.money.length > 0 && (
        <Card className="gap-2">
          <div className="flex items-baseline justify-between gap-3">
            <h2 className="text-base font-semibold">Bank and cash</h2>
            <span data-testid="accounts-money-total" className="text-sm font-semibold tabular-nums">{money(data.moneyTotal)}</span>
          </div>
          <ul className="flex flex-col">{data.money.map(row)}</ul>
        </Card>
      )}

      {data.cards.length > 0 && (
        <Card className="gap-2">
          <div className="flex items-baseline justify-between gap-3">
            <h2 className="text-base font-semibold">Credit cards</h2>
            <span className="text-sm tabular-nums">
              <span className="font-semibold">{money(data.owed)}</span>
              <span className="text-muted-foreground"> owed</span>
            </span>
          </div>
          {data.limits > 0 && (
            <p className="text-xs text-muted-foreground">
              {money(data.limits - data.owed)} available of {money(data.limits)} ({Math.round((Math.max(0, data.owed) / data.limits) * 100)}% used)
            </p>
          )}
          <ul className="flex flex-col">{data.cards.map(row)}</ul>
        </Card>
      )}

      {data.archived.length > 0 && (
        <details className="group rounded-2xl border bg-card px-5 py-3">
          <summary className="flex cursor-pointer list-none items-center gap-2 text-sm font-medium text-muted-foreground">
            <Archive className="size-4" /> Archived ({data.archived.length})
            <ChevronDown className="ml-auto size-4 transition-transform group-open:rotate-180" />
          </summary>
          <ul className="mt-2 flex flex-col">{data.archived.map(row)}</ul>
        </details>
      )}
    </div>
  );
}
