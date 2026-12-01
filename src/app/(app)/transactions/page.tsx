"use client";

import { Plus, ReceiptText, SearchX } from "lucide-react";
import { useMemo, useState } from "react";
import { EmptyState } from "@/components/shared/empty-state";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { filterTransactions, shownTotals, transactionRows } from "@/domain/transactions";
import { useLedger } from "@/features/ledger/use-ledger";
import { useMoney } from "@/features/profile/use-money";
import { useQuickAdd } from "@/features/quick-add/store";
import { dayHeading, EntryItem, groupByDay } from "@/features/transactions/entry-item";
import { resolveFilter, TransactionFilters, useTransactionFilters } from "@/features/transactions/filters";

const PAGE = 60;

/** Every transaction: search, filter by date, type, account and category; tap one for details, edit, duplicate or delete. */
export default function TransactionsPage() {
  const ledger = useLedger();
  const { today, money, currency, format } = useMoney();
  const openEntry = useQuickAdd((s) => s.openEntry);
  const filters = useTransactionFilters();
  const [shown, setShown] = useState(PAGE);

  const rows = useMemo(
    () => (ledger ? transactionRows(ledger.entries, ledger.postings, ledger.accountsById, ledger.categoriesById, format.decimals) : null),
    [ledger, format.decimals],
  );
  const filter = resolveFilter(filters, today);
  const filterKey = JSON.stringify(filter);
  const visible = useMemo(
    () => (rows && ledger ? filterTransactions(rows, filter, ledger.categories) : []),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- filterKey stands for filter
    [rows, ledger, filterKey],
  );
  const [lastKey, setLastKey] = useState(filterKey);
  if (lastKey !== filterKey) {
    // a new search starts at the top of the list
    setLastKey(filterKey);
    setShown(PAGE);
  }
  const receipts = useMemo(() => {
    const m = new Map<string, number>();
    for (const a of ledger?.attachments ?? []) m.set(a.entry_id, (m.get(a.entry_id) ?? 0) + 1);
    return m;
  }, [ledger?.attachments]);

  if (!ledger || !rows) return null;

  if (rows.length === 0) {
    return (
      <EmptyState icon={ReceiptText} title="No transactions yet">
        <p>Record income, spending and transfers. Everything you add shows up here, newest first.</p>
        <Button className="mt-4" onClick={() => openEntry("expense")}>
          <Plus /> Add a transaction
        </Button>
      </EmptyState>
    );
  }

  const accounts = ledger.accounts.filter((a) => !a.is_system && !a.deleted_at).sort((a, b) => a.sort_order - b.sort_order || a.name.localeCompare(b.name));
  const categories = ledger.categories.filter((c) => !c.deleted_at).sort((a, b) => a.sort_order - b.sort_order || a.name.localeCompare(b.name));
  const totals = shownTotals(visible, currency);
  const groups = groupByDay(visible.slice(0, shown).map((r) => r.summary));

  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-center justify-between gap-3">
        <p className="text-sm text-muted-foreground" data-testid="shown-count">
          {totals.count === rows.length ? `${rows.length} transaction${rows.length === 1 ? "" : "s"}` : `${totals.count} of ${rows.length} transactions`}
        </p>
        <Button size="sm" onClick={() => openEntry("expense")}>
          <Plus /> Add
        </Button>
      </div>

      <TransactionFilters accounts={accounts} categories={categories} />

      <div className="grid grid-cols-2 gap-2 rounded-2xl bg-secondary/60 p-3 text-center" aria-live="polite">
        <div className="min-w-0">
          <p className="text-xs text-muted-foreground">Money in</p>
          <p className="truncate text-sm font-semibold text-success tabular-nums" data-testid="shown-in">{money(totals.moneyIn)}</p>
        </div>
        <div className="min-w-0">
          <p className="text-xs text-muted-foreground">Spent</p>
          <p className="truncate text-sm font-semibold tabular-nums" data-testid="shown-out">{money(totals.moneyOut)}</p>
        </div>
      </div>

      {visible.length === 0 ? (
        <EmptyState icon={SearchX} title="Nothing matches">
          <p>Try other words, or clear the filters.</p>
          <Button variant="outline" className="mt-4" onClick={filters.clear}>Clear search and filters</Button>
        </EmptyState>
      ) : (
        <Card className="gap-3">
          <ol className="flex flex-col gap-4" data-testid="transaction-list">
            {groups.map((g) => (
              <li key={g.date}>
                <p className="mb-1 text-xs font-medium text-muted-foreground">{dayHeading(g.date, today)}</p>
                <ul className="-mx-2 flex flex-col">
                  {g.items.map((e) => (
                    <EntryItem key={e.id} entry={e} money={money} receipts={receipts.get(e.id) ?? 0} />
                  ))}
                </ul>
              </li>
            ))}
          </ol>
          {visible.length > shown && (
            <Button variant="outline" size="sm" onClick={() => setShown((n) => n + PAGE)}>
              Show more ({visible.length - shown} left)
            </Button>
          )}
        </Card>
      )}
      <p className="text-center text-xs text-muted-foreground">Transfers and card payments move your own money, so they never count as money in or spent.</p>
    </div>
  );
}
