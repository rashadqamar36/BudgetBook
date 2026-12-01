"use client";

import { CloudUpload, Copy, Pencil, Trash2 } from "lucide-react";
import { useMemo, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { maskedNumber } from "@/domain/accounts";
import { formatDay } from "@/domain/periods";
import { ENTRY_LABELS, summarizeEntry } from "@/domain/reports";
import { isPaymentMethod, PAYMENT_METHODS, readEntry } from "@/domain/transactions";
import { accountClassOf } from "@/domain/types";
import { removeReceipt } from "@/features/attachments/receipt-file";
import { ReceiptGallery } from "@/features/attachments/receipts";
import type { LiveLedger } from "@/features/ledger/use-ledger";
import { useMoney } from "@/features/profile/use-money";
import { useQuickAdd } from "@/features/quick-add/store";
import { useSync } from "@/features/sync/sync-provider";
import { cn } from "@/lib/utils";

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex items-start justify-between gap-4 border-b py-2.5 last:border-0">
      <dt className="shrink-0 text-sm text-muted-foreground">{label}</dt>
      <dd className="min-w-0 text-right text-sm break-words">{children}</dd>
    </div>
  );
}

/** Everything about one transaction, with edit, duplicate and delete. */
export function EntryDetails({ ledger, entryId }: { ledger: LiveLedger; entryId: string }) {
  const { db, write } = useSync();
  const { money } = useMoney();
  const { editEntry, duplicateEntry, openAccount, close } = useQuickAdd();
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const entry = ledger.entries.find((e) => e.id === entryId && !e.deleted_at);
  const postings = useMemo(() => ledger.postings.filter((p) => p.entry_id === entryId), [ledger.postings, entryId]);
  const receipts = ledger.attachments.filter((a) => a.entry_id === entryId);

  if (!entry) return <p className="text-sm text-muted-foreground">This transaction was deleted.</p>;

  const summary = summarizeEntry(entry, postings, ledger.accountsById, ledger.categoriesById);
  const fields = readEntry(entry, postings);
  const categoryLines = postings.filter((p) => p.category_id);
  const accountLines = postings.filter((p) => p.account_id && !ledger.accountsById.get(p.account_id)?.is_system);
  const openingFor = entry.type === "opening_balance" ? accountLines[0]?.account_id : undefined;

  const remove = async () => {
    setBusy(true);
    setError(null);
    try {
      if (db) for (const r of receipts) await removeReceipt(db, write, r);
      await write({ entity: "journal_entries", id: entry.id, op: "delete" });
      toast.success(`${ENTRY_LABELS[entry.type]} deleted`);
      close();
    } catch (e) {
      setError(e instanceof Error ? `Could not delete: ${e.message}` : "Could not delete. Please try again.");
      setBusy(false);
    }
  };

  return (
    <div className="flex flex-col gap-5" data-testid="entry-details">
      <div className="flex flex-col items-center gap-1 text-center">
        <p className="text-sm text-muted-foreground">{ENTRY_LABELS[entry.type]}</p>
        <p className={cn("text-3xl font-semibold tracking-tight tabular-nums", summary.direction === "in" && "text-success")} data-testid="entry-amount">
          {summary.direction === "in" ? "+" : summary.direction === "out" ? "−" : ""}
          {money(summary.amount)}
        </p>
        <p className="text-base font-medium">{summary.title}</p>
        <p className="text-sm text-muted-foreground">{formatDay(entry.occurred_on, "long")}</p>
        {entry._pending === 1 && (
          <p className="mt-1 flex items-center gap-1 text-xs text-muted-foreground">
            <CloudUpload className="size-3.5" /> Saved on this device, not synced yet
          </p>
        )}
      </div>

      <dl className="flex flex-col">
        {categoryLines.map((p) => {
          const c = ledger.categoriesById.get(p.category_id!);
          const parent = c?.parent_id ? ledger.categoriesById.get(c.parent_id) : undefined;
          return (
            <Row key={p.id} label="Category">
              {parent ? `${parent.name} › ` : ""}{c?.name ?? "Category"}
              {c?.archived_at || c?.deleted_at ? <span className="text-muted-foreground"> (archived)</span> : null}
              {categoryLines.length > 1 && <span className="block text-xs text-muted-foreground tabular-nums">{money(Math.abs(p.amount))}</span>}
            </Row>
          );
        })}
        {entry.payee_or_source && <Row label={entry.type === "income" ? "Source" : "Paid to"}>{entry.payee_or_source}</Row>}
        {entry.payment_method && <Row label="Payment method">{isPaymentMethod(entry.payment_method) ? PAYMENT_METHODS[entry.payment_method] : entry.payment_method}</Row>}
        {entry.reference && <Row label="Reference">{entry.reference}</Row>}
        {entry.description && entry.description !== summary.title && <Row label="Description">{entry.description}</Row>}
        {entry.notes && <Row label="Notes"><span className="whitespace-pre-wrap">{entry.notes}</span></Row>}
      </dl>

      <div className="flex flex-col gap-2">
        <h3 className="text-sm font-semibold">Effect on your accounts</h3>
        <ul className="flex flex-col rounded-xl border px-3" data-testid="entry-effect">
          {accountLines.map((p) => {
            const a = ledger.accountsById.get(p.account_id!);
            const liability = a ? accountClassOf(a.kind) === "liability" : false;
            // as the person reads it: for a card, a purchase raises what is owed
            const change = liability ? -p.amount : p.amount;
            const label = liability ? (change > 0 ? "owed more" : "owed less") : change > 0 ? "money in" : "money out";
            return (
              <li key={p.id} className="flex items-center justify-between gap-3 border-b py-2.5 last:border-0">
                <span className="min-w-0 truncate text-sm">
                  {a?.name ?? "Account"}
                  {a?.number_last4 ? <span className="text-muted-foreground"> {maskedNumber(a.number_last4)}</span> : null}
                </span>
                <span className="shrink-0 text-right text-sm tabular-nums">
                  <span className="font-medium">{change > 0 ? "+" : "−"}{money(Math.abs(change))}</span>
                  <span className="block text-xs text-muted-foreground">{label}</span>
                </span>
              </li>
            );
          })}
        </ul>
        <p className="text-xs text-muted-foreground">
          {summary.direction === "move"
            ? "Moves money between your own accounts: not income or spending."
            : summary.direction === "in"
              ? "Counted as income."
              : entry.type === "card_purchase"
                ? "Counted as spending once, now. Paying the card later is not counted again."
                : "Counted as spending."}
        </p>
      </div>

      {receipts.length > 0 && (
        <div className="flex flex-col gap-2">
          <h3 className="text-sm font-semibold">Receipt{receipts.length === 1 ? "" : "s"}</h3>
          <ReceiptGallery attachments={receipts} />
        </div>
      )}

      {error && <p role="alert" className="rounded-xl bg-destructive/10 px-3 py-2 text-sm text-destructive">{error}</p>}

      {confirming ? (
        <div role="alertdialog" aria-label="Delete transaction" className="flex flex-col gap-3 rounded-2xl border border-destructive/40 p-4">
          <p className="text-sm">
            Delete this {ENTRY_LABELS[entry.type].toLowerCase()} of {money(summary.amount)}? Account balances
            {summary.direction === "move" ? "" : ", income and spending"} go back to how they were without it.
            {receipts.length ? " Its receipts are deleted too." : ""}
          </p>
          <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
            <Button variant="outline" disabled={busy} onClick={() => setConfirming(false)}>Keep it</Button>
            <Button variant="destructive" disabled={busy} onClick={() => void remove()}>Delete transaction</Button>
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-3 gap-2">
          {fields ? (
            <>
              <Button variant="outline" onClick={() => editEntry(entry.id, fields.type)}><Pencil /> Edit</Button>
              <Button variant="outline" onClick={() => duplicateEntry(entry.id, fields.type)}><Copy /> Duplicate</Button>
            </>
          ) : openingFor ? (
            <Button variant="outline" className="col-span-2" onClick={() => openAccount(openingFor)}><Pencil /> Change in account</Button>
          ) : (
            <p className="col-span-2 self-center text-xs text-muted-foreground">
              {entry.type === "adjustment" ? "A correction: delete it and correct the balance again to change it." : "This kind of transaction is edited from its account."}
            </p>
          )}
          {entry.type !== "opening_balance" && (
            <Button variant="outline" className="text-destructive" onClick={() => setConfirming(true)}><Trash2 /> Delete</Button>
          )}
        </div>
      )}
    </div>
  );
}
