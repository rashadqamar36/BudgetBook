"use client";

import { Archive, ArchiveRestore, ArrowDownLeft, ArrowLeftRight, ChevronLeft, ArrowUpRight, CreditCard, Pencil, Scale, Wallet, type LucideIcon } from "lucide-react";
import Link from "next/link";
import { useMemo, useState } from "react";
import { toast } from "sonner";
import { EmptyState } from "@/components/shared/empty-state";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { accountHistory, cardStatements, cardSummary, maskedNumber } from "@/domain/accounts";
import { formatDay } from "@/domain/periods";
import { accountBalances, displayBalance, isCashLike, summarizeEntry, type EntrySummary } from "@/domain/reports";
import { accountClassOf, type Posting } from "@/domain/types";
import { useLedger } from "@/features/ledger/use-ledger";
import { useMoney } from "@/features/profile/use-money";
import { useQuickAdd } from "@/features/quick-add/store";
import { useSync } from "@/features/sync/sync-provider";
import { cn } from "@/lib/utils";
import { KIND_LABELS, NETWORK_LABELS } from "./appearance";
import { CategoryAvatar } from "@/features/categories/category-avatar";
import { MoneyCard } from "./money-card";
import { CardLimits, CurrentCycle, Statements } from "./card-panel";
import { prepareArchive } from "./prepare-account";

const PAGE = 50;

function Action({ icon: Icon, label, onClick, disabled }: { icon: LucideIcon; label: string; onClick: () => void; disabled?: boolean }) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className="flex flex-col items-center gap-1.5 rounded-3xl border border-transparent bg-card px-2 py-3 text-xs font-semibold shadow-[var(--shadow-card)] transition hover:bg-accent dark:border-border active:scale-[0.98] disabled:opacity-50"
    >
      <span className="grid size-10 place-items-center rounded-full bg-primary text-primary-foreground shadow-md shadow-primary/25">
        <Icon className="size-4" />
      </span>
      {label}
    </button>
  );
}

export function AccountDetail({ id }: { id: string }) {
  const ledger = useLedger();
  const { write } = useSync();
  const { today, currency, money } = useMoney();
  const { openEntry, openAccount, openAdjust, openDetails } = useQuickAdd();
  const [shown, setShown] = useState(PAGE);
  const [confirmArchive, setConfirmArchive] = useState(false);

  const view = useMemo(() => {
    if (!ledger) return null;
    const account = ledger.accountsById.get(id);
    if (!account || account.deleted_at || account.is_system) return { account: null } as const;
    const byEntry = new Map<string, Posting[]>();
    for (const p of ledger.postings) {
      const list = byEntry.get(p.entry_id);
      if (list) list.push(p);
      else byEntry.set(p.entry_id, [p]);
    }
    const history = accountHistory(account, ledger.entries, ledger.postings).reverse();
    const entriesById = new Map(ledger.entries.map((e) => [e.id, e]));
    const summaries = new Map<string, EntrySummary>();
    for (const row of history) {
      const e = entriesById.get(row.entryId)!;
      summaries.set(row.entryId, summarizeEntry(e, byEntry.get(e.id) ?? [], ledger.accountsById, ledger.categoriesById));
    }
    const balance = displayBalance(account, accountBalances(ledger.live, today).get(account.id) ?? 0);
    const card = account.kind === "credit_card" ? (ledger.cards ?? []).find((c) => c.id === account.id && !c.deleted_at) ?? null : null;
    const cashAccounts = ledger.accounts.filter((a) => !a.deleted_at && !a.archived_at && !a.is_system && isCashLike(a.kind));
    return {
      account,
      card,
      balance,
      history,
      summaries,
      statements: card ? cardStatements(card, ledger.entries, ledger.postings, today, 12) : [],
      cashAccounts,
    };
  }, [ledger, id, today]);

  if (!view) return null;
  const { account } = view;
  if (!account) {
    return (
      <EmptyState icon={Wallet} title="Account not found">
        It may have been removed on another device. <Link href="/accounts/" className="font-medium text-primary">Back to accounts</Link>
      </EmptyState>
    );
  }

  const isCard = account.kind === "credit_card";
  const liability = accountClassOf(account.kind) === "liability";
  const archived = !!account.archived_at;
  const masked = maskedNumber(account.number_last4);
  const summary = isCard ? cardSummary(view.balance, view.card?.credit_limit ?? 0) : null;
  const hasOtherCash = view.cashAccounts.some((a) => a.id !== account.id);

  const toggleArchive = async () => {
    if (!archived && view.balance !== 0 && !confirmArchive) {
      setConfirmArchive(true);
      return;
    }
    await write(prepareArchive(account, !archived, today));
    setConfirmArchive(false);
    toast.success(archived ? `${account.name} restored` : `${account.name} archived`);
  };

  return (
    <div className="flex flex-col gap-4">
      <Link href="/accounts/" className="-mb-1 flex w-fit items-center gap-1 text-[17px] font-medium text-primary">
        <ChevronLeft className="size-5" /> Accounts
      </Link>

      <div className="mx-auto w-full max-w-md md:mx-0">
        <MoneyCard
          variant="hero"
          account={account}
          card={view.card}
          amountLabel={liability ? "Outstanding" : "Current balance"}
          amount={money(view.balance)}
          amountTestId="account-balance"
          footnote={view.card?.card_name}
        />
      </div>
      <div className="-mt-1 flex flex-wrap items-center gap-2">
        <p className="min-w-0 flex-1 truncate text-sm text-muted-foreground">
          {[KIND_LABELS[account.kind], account.institution_name, view.card?.network && NETWORK_LABELS[view.card.network], masked].filter(Boolean).join(" · ")}
        </p>
        {archived && <span className="rounded-full bg-card px-2.5 py-1 text-xs font-medium shadow-[var(--shadow-card)]">Archived</span>}
      </div>
      {account.currency !== currency && <p className="-mt-2 text-xs text-muted-foreground">In {account.currency}; not included in your totals.</p>}
      {(summary || account.notes) && (
        <Card className="gap-4">
          {summary && <CardLimits summary={summary} money={money} />}
          {account.notes && <p className="whitespace-pre-line rounded-xl bg-secondary p-3 text-sm">{account.notes}</p>}
        </Card>
      )}

      {!archived && (
        <div className="grid grid-cols-4 gap-2">
          {isCard ? (
            <>
              <Action icon={ArrowUpRight} label="Purchase" onClick={() => openEntry("card_purchase", { cardAccountId: account.id })} />
              <Action icon={CreditCard} label="Pay card" disabled={view.cashAccounts.length === 0} onClick={() => openEntry("card_payment", { cardAccountId: account.id, amount: view.balance > 0 ? view.balance : undefined })} />
              <Action icon={Scale} label="Correct" onClick={() => openAdjust(account.id)} />
              <Action icon={Pencil} label="Edit" onClick={() => openAccount(account.id)} />
            </>
          ) : (
            <>
              <Action icon={ArrowDownLeft} label="Add money" onClick={() => openEntry("income", { toAccountId: account.id })} />
              <Action icon={ArrowUpRight} label="Spend" onClick={() => openEntry("expense", { fromAccountId: account.id })} />
              <Action icon={ArrowLeftRight} label="Transfer" disabled={!hasOtherCash} onClick={() => openEntry("transfer", { fromAccountId: account.id })} />
              <Action icon={Scale} label="Correct" onClick={() => openAdjust(account.id)} />
            </>
          )}
        </div>
      )}

      {isCard && view.statements.length > 0 && !archived && (
        <CurrentCycle statements={view.statements} today={today} money={money} onPay={(amount) => openEntry("card_payment", { cardAccountId: account.id, amount })} />
      )}
      {isCard && view.statements.length > 0 && <Statements statements={view.statements} summaries={view.summaries} today={today} money={money} />}

      <Card className="gap-3">
        <div className="flex items-baseline justify-between">
          <h2 className="text-base font-semibold">History</h2>
          <span className="text-xs text-muted-foreground">{liability ? "Owed after" : "Balance after"}</span>
        </div>
        {view.history.length === 0 ? (
          <p className="py-2 text-sm text-muted-foreground">No transactions yet.</p>
        ) : (
          <ul className="flex flex-col" data-testid="account-history">
            {view.history.slice(0, shown).map((row) => {
              const e = view.summaries.get(row.entryId)!;
              const up = row.change > 0;
              return (
                <li key={row.entryId} className="border-b border-border/60 last:border-0">
                  <button type="button" onClick={() => openDetails(row.entryId)} className="flex w-full items-center gap-3 py-2.5 text-left">
                  <CategoryAvatar size="sm" category={e.direction === "move" ? null : e.category} fallbackIcon={e.direction === "in" ? ArrowDownLeft : e.direction === "out" ? ArrowUpRight : ArrowLeftRight} />
                  <span className="block min-w-0 flex-1">
                    <span className="block truncate text-[15px] font-semibold">{e.title}</span>
                    <span className="block truncate text-xs text-muted-foreground">{formatDay(row.date)} · {e.detail}</span>
                  </span>
                  <span className="block shrink-0 text-right">
                    <span className={cn("block text-sm font-semibold tabular-nums", !liability && up && "text-success")}>
                      {up ? "+" : "−"}{money(Math.abs(row.change))}
                    </span>
                    <span className="block text-xs text-muted-foreground tabular-nums">{money(row.balance)}</span>
                  </span>
                  </button>
                </li>
              );
            })}
          </ul>
        )}
        {view.history.length > shown && (
          <Button variant="outline" size="sm" onClick={() => setShown((n) => n + PAGE)}>
            Show more
          </Button>
        )}
      </Card>

      <Card className="gap-3">
        <h2 className="text-base font-semibold">Manage</h2>
        <div className="flex flex-wrap gap-2">
          {isCard || archived ? null : (
            <Button variant="outline" size="sm" onClick={() => openAccount(account.id)}>
              <Pencil /> Edit details
            </Button>
          )}
          <Button variant={confirmArchive ? "destructive" : "outline"} size="sm" onClick={() => void toggleArchive()}>
            {archived ? <ArchiveRestore /> : <Archive />}
            {archived ? "Restore" : confirmArchive ? "Archive anyway" : "Archive"}
          </Button>
        </div>
        {confirmArchive && (
          <p className="text-sm text-muted-foreground">
            This account still {liability ? "has" : "holds"} {money(view.balance)}. Archived accounts keep their history and still count in your net worth,
            but new transactions can&apos;t use them. Consider a transfer or a correction first.
          </p>
        )}
        {!confirmArchive && (
          <p className="text-xs text-muted-foreground">Archiving hides the account from forms but keeps every transaction. Accounts are never deleted, so your history stays complete.</p>
        )}
      </Card>
    </div>
  );
}
