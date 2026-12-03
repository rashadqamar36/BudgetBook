"use client";

import { Archive, ChevronDown, Plus, Search, SearchX, Wallet } from "lucide-react";
import { useMemo, useState } from "react";
import { EmptyState } from "@/components/shared/empty-state";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { maskedNumber } from "@/domain/accounts";
import { accountBalances, displayBalance, visibleAccounts } from "@/domain/reports";
import type { Account } from "@/domain/types";
import { AccountRow, accountHref } from "@/features/accounts/account-row";
import { KIND_LABELS } from "@/features/accounts/appearance";
import { MoneyCard } from "@/features/accounts/money-card";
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
  const [query, setQuery] = useState("");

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

  const q = query.trim().toLowerCase();
  const matches = (a: Account) =>
    !q || [a.name, a.institution_name, KIND_LABELS[a.kind], a.number_last4, data.cardDetails.get(a.id)?.card_name].some((t) => t?.toLowerCase().includes(q));
  const moneyShown = data.money.filter(matches);
  const cardsShown = data.cards.filter(matches);

  const tile = (a: Account) => {
    const card = data.cardDetails.get(a.id);
    const shown = displayBalance(a, data.balances.get(a.id) ?? 0);
    const isCard = a.kind === "credit_card";
    const available = card && card.credit_limit > 0 ? card.credit_limit - shown : null;
    return (
      <li key={a.id} className="min-w-0">
        <MoneyCard
          account={a}
          card={card}
          href={accountHref(a.id)}
          amountLabel={isCard ? "Owed" : "Balance"}
          amount={money(shown)}
          footnote={
            a.currency !== currency
              ? `${a.currency}, not in totals`
              : available != null
                ? `${money(available)} available`
                : maskedNumber(a.number_last4)
                  ? null
                  : KIND_LABELS[a.kind]
          }
        />
      </li>
    );
  };

  return (
    <div className="flex flex-col gap-6">
      <div className="flex items-center gap-2">
        <div className="relative min-w-0 flex-1">
          <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input type="search" aria-label="Search accounts" placeholder="Search" value={query} onChange={(e) => setQuery(e.target.value)} className="search-field h-10 pl-9" enterKeyHint="search" />
        </div>
        <Button size="sm" className="h-10" onClick={() => openAccount()}>
          <Plus /> Add account
        </Button>
      </div>

      {data.money.length > 0 && moneyShown.length > 0 && (
        <section className="flex flex-col gap-3" aria-labelledby="acc-money">
          <div className="flex items-baseline justify-between gap-3">
            <h2 id="acc-money" className="text-xl font-bold tracking-tight">Bank and cash</h2>
            <span data-testid="accounts-money-total" className="text-sm font-semibold tabular-nums">{money(data.moneyTotal)}</span>
          </div>
          <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">{moneyShown.map(tile)}</ul>
        </section>
      )}

      {data.cards.length > 0 && cardsShown.length > 0 && (
        <section className="flex flex-col gap-3" aria-labelledby="acc-cards">
          <div className="flex flex-col gap-0.5">
            <div className="flex items-baseline justify-between gap-3">
              <h2 id="acc-cards" className="text-xl font-bold tracking-tight">Credit cards</h2>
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
          </div>
          <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">{cardsShown.map(tile)}</ul>
        </section>
      )}

      {q && moneyShown.length + cardsShown.length === 0 && (
        <EmptyState icon={SearchX} title="No accounts match">
          <p>Try another name, bank or the last 4 digits.</p>
        </EmptyState>
      )}

      {data.archived.length > 0 && (
        <details className="group rounded-3xl bg-card px-5 py-3 shadow-[var(--shadow-card)]">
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
