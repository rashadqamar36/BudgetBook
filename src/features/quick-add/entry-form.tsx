"use client";

import { ArrowLeftRight, ChevronDown, CreditCard, Loader2, Minus, Plus, Wallet, type LucideIcon } from "lucide-react";
import { useMemo, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { formatMoney, minorToInput, parseAmount } from "@/domain/money";
import { NativeSelect } from "@/components/ui/native-select";
import { isCashLike, ENTRY_LABELS } from "@/domain/reports";
import { PAYMENT_METHODS, readEntry, suggestedPaymentMethod } from "@/domain/transactions";
import { budgetMonth, crossedBudgets, withEntry } from "@/domain/budgets";
import { recurrenceEntryId } from "@/domain/ids";
import { formatDay, monthKey } from "@/domain/periods";
import type { Account, PostingInput } from "@/domain/types";
import { addReceipt, removeReceipt } from "@/features/attachments/receipt-file";
import { ReceiptPicker, type DraftReceipt } from "@/features/attachments/receipts";
import { useAuth } from "@/features/auth/auth-provider";
import { NewCategoryInline } from "@/features/categories/category-form";
import type { LiveLedger } from "@/features/ledger/use-ledger";
import { useMoney } from "@/features/profile/use-money";
import { advanceRule, ruleEntryFields } from "@/features/recurring/prepare-recurring";
import { useSync } from "@/features/sync/sync-provider";
import { cn } from "@/lib/utils";
import { AccountSelect, AmountInput, CategorySelect, Field, Input } from "./fields";
import { prepareEntry } from "./prepare";
import { useQuickAdd, type EntryPreset, type Occurrence, type QuickAddType } from "./store";

export const QUICK_TYPES: { type: QuickAddType; label: string; icon: LucideIcon }[] = [
  { type: "expense", label: "Expense", icon: Minus },
  { type: "income", label: "Income", icon: Plus },
  { type: "transfer", label: "Transfer", icon: ArrowLeftRight },
  { type: "card_purchase", label: "Card purchase", icon: CreditCard },
  { type: "card_payment", label: "Card payment", icon: Wallet },
];

const HELP: Record<QuickAddType, string> = {
  expense: "Money spent from a bank account or cash.",
  income: "Money received, such as salary.",
  transfer: "Moving your own money between accounts. Not income or spending.",
  card_purchase: "Spending on a credit card. Counted as spending now, once.",
  card_payment: "Paying the card bill from your bank. Not counted as spending again.",
};

const LAST_KEY = "budgetbook-quick-add-last";

function remembered(): Record<string, string> {
  try {
    return JSON.parse(localStorage.getItem(LAST_KEY) ?? "{}");
  } catch {
    return {};
  }
}

function remember(values: Record<string, string | undefined>) {
  try {
    localStorage.setItem(LAST_KEY, JSON.stringify({ ...remembered(), ...Object.fromEntries(Object.entries(values).filter(([, v]) => v)) }));
  } catch {
    /* private mode: nothing to remember */
  }
}

/** Rows a form can offer: not deleted or archived, plus any the entry being edited already uses. */
function usable<T extends { id: string; deleted_at: string | null; archived_at: string | null }>(rows: T[], keep: Set<string> = new Set()): T[] {
  return rows.filter((r) => keep.has(r.id) || (!r.deleted_at && !r.archived_at));
}

export function EntryForm({ ledger, type, preset, editId, copyOf, occurrence }: { ledger: LiveLedger; type: QuickAddType; preset?: EntryPreset; editId?: string; copyOf?: string; occurrence?: Occurrence }) {
  const { db, write } = useSync();
  const { user } = useAuth();
  const { today, format, currency, money } = useMoney();
  const { switchType, openAccount, close } = useQuickAdd();

  // The saved entry this form edits (editId) or copies (copyOf), read back into fields.
  const sourceId = editId ?? copyOf;
  const source = useMemo(() => {
    const entry = sourceId ? ledger.entries.find((e) => e.id === sourceId && !e.deleted_at) : undefined;
    if (!entry) return null;
    const postings = ledger.postings.filter((p) => p.entry_id === entry.id);
    return { entry, postings, fields: readEntry(entry, postings) };
    // read once when the form opens; later syncs must not reset what is typed
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sourceId]);
  const editing = editId && source ? source : null;
  // Recording one date of a recurring rule: start from the rule's transaction.
  const rule = occurrence ? (ledger.rules ?? []).find((r) => r.id === occurrence.ruleId && !r.deleted_at) ?? null : null;
  const occurrenceId = occurrence ? recurrenceEntryId(occurrence.ruleId, occurrence.date) : null;
  const alreadyRecorded = !!occurrenceId && ledger.entries.some((e) => e.id === occurrenceId);
  const f = source?.fields ?? (rule ? ruleEntryFields(rule) : null);
  const keep = new Set([f?.fromAccountId, f?.toAccountId, f?.cardAccountId, f?.categoryId].filter((x): x is string => !!x && !!editing));

  const accounts = usable(ledger.accounts, keep).filter((a) => !a.is_system).sort((a, b) => a.sort_order - b.sort_order || a.name.localeCompare(b.name));
  const cashLike = accounts.filter((a) => isCashLike(a.kind));
  const cards = accounts.filter((a) => a.kind === "credit_card");
  const categories = usable(ledger.categories, keep).sort((a, b) => a.sort_order - b.sort_order || a.name.localeCompare(b.name));
  const expenseCats = categories.filter((c) => c.kind === "expense");
  const incomeCats = categories.filter((c) => c.kind === "income");

  const last = remembered();
  const pick = (list: Account[], key: string, avoid?: string) =>
    list.find((a) => a.id === last[key] && a.id !== avoid)?.id ?? list.find((a) => a.id !== avoid)?.id ?? "";

  const initialAmount = f?.amount ?? preset?.amount;
  const [amount, setAmount] = useState(() => (initialAmount ? minorToInput(initialAmount, format.decimals) : ""));
  const [date, setDate] = useState(editing ? editing.entry.occurred_on : occurrence?.date ?? today);
  // Empty until the person chooses; until then the last-used (or first) account is shown.
  // Worked out on every render, so an account added a moment ago is picked up.
  const [fromChoice, setFrom] = useState(f?.fromAccountId ?? preset?.fromAccountId ?? "");
  const [toChoice, setTo] = useState(f?.toAccountId ?? preset?.toAccountId ?? "");
  const [cardChoice, setCard] = useState(f?.cardAccountId ?? preset?.cardAccountId ?? "");
  const fromAccountId = fromChoice || pick(cashLike, "from");
  const toAccountId = toChoice || (type === "transfer" ? pick(cashLike, "to", fromAccountId) : pick(cashLike, "into"));
  const cardAccountId = cardChoice || pick(cards, "card");
  const [categoryId, setCategory] = useState(f?.categoryId ?? "");
  const [description, setDescription] = useState(source?.entry.description ?? rule?.description ?? "");
  const [notes, setNotes] = useState(source?.entry.notes ?? "");
  const [sourceName, setSourceName] = useState(source?.entry.payee_or_source ?? rule?.template.payee_or_source ?? "");
  const [reference, setReference] = useState(editing?.entry.reference ?? rule?.template.reference ?? "");
  // null: follow the account (cash is "Cash"); "" or a key: the person's choice
  const [methodChoice, setMethod] = useState<string | null>(source ? source.entry.payment_method ?? "" : rule ? rule.template.payment_method ?? "" : null);
  const paymentMethod = methodChoice ?? suggestedPaymentMethod(ledger.accountsById.get(fromAccountId)?.kind);
  const savedReceipts = editing ? ledger.attachments.filter((a) => a.entry_id === editing.entry.id) : [];
  const [drafts, setDrafts] = useState<DraftReceipt[]>([]);
  const [removed, setRemoved] = useState<Set<string>>(new Set());
  const hasExtras = !!(source?.entry.notes || editing?.entry.reference || savedReceipts.length);
  const [more, setMore] = useState(hasExtras);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);

  const needsCard = type === "card_purchase" || type === "card_payment";
  const hasCategory = type === "expense" || type === "income" || type === "card_purchase";
  const takesReceipt = hasCategory;
  const missing = cashLike.length === 0 && type !== "card_purchase" ? "account" : needsCard && cards.length === 0 ? "card" : type === "transfer" && cashLike.length < 2 ? "second" : null;

  const submit = async (again: boolean) => {
    const result = prepareEntry(
      {
        type, amount: parseAmount(amount, format.decimals), date, fromAccountId, toAccountId, cardAccountId, categoryId,
        description, notes, source: sourceName, reference, paymentMethod,
      },
      ledger.accounts,
      ledger.categories,
      editing ? { entry: editing.entry, postings: editing.postings } : undefined,
    );
    if (!result.ok) {
      setErrors(result.errors);
      if (result.errors.reference || result.errors.paymentMethod) setMore(true);
      return;
    }
    setErrors({});
    setSaving(true);
    try {
      let { id, write: change } = result.value;
      if (occurrence && rule && change) {
        // the occurrence's own id, so no other device can record this date again
        id = occurrenceId!;
        change = { ...change, id, data: { ...change.data, recurring_rule_id: rule.id, recurrence_date: occurrence.date } };
      }
      const alerts = change?.data?.postings && hasCategory ? budgetAlertsAfter(id, change.data.postings as PostingInput[], date) : [];
      const receiptsChanged = takesReceipt && (drafts.length > 0 || removed.size > 0);
      if (change) await write(change);
      if (occurrence && rule && change) {
        const advance = advanceRule(rule, ledger.entries, [occurrence.date]);
        if (advance) await write(advance);
      }
      if (receiptsChanged && db && user) {
        // the entry is saved; a receipt that cannot be kept must not make it look unsaved
        try {
          for (const a of savedReceipts.filter((r) => removed.has(r.id))) await removeReceipt(db, write, a);
          for (const d of drafts) await addReceipt(db, write, user.id, id, d);
        } catch (e) {
          toast.error(`Saved, but the receipt could not be kept on this device${e instanceof Error ? `: ${e.message}` : ""}. Edit the transaction to try again.`);
        }
      }
      if (!editing) remember({ from: type === "income" ? undefined : fromAccountId, into: type === "income" ? toAccountId : undefined, to: type === "transfer" ? toAccountId : undefined, card: needsCard ? cardAccountId : undefined });
      const value = formatMoney(parseAmount(amount, format.decimals)!, format);
      toast.success(editing ? (change || receiptsChanged ? `${ENTRY_LABELS[type]} updated` : "Nothing changed") : `${ENTRY_LABELS[type]} of ${value} saved`);
      for (const a of alerts) {
        if (a.status === "over") toast.error(`${a.categoryName} budget is over by ${money(-a.remaining)}`);
        else toast.warning(`${a.categoryName} budget is at ${a.percent}%. ${money(a.remaining)} left this month.`);
      }
      if (again && !editing) {
        setAmount("");
        setDescription("");
        setNotes("");
        setSourceName("");
        setReference("");
        drafts.forEach((d) => d.preview && URL.revokeObjectURL(d.preview));
        setDrafts([]);
        document.getElementById("qa-amount")?.focus();
      } else close();
    } catch (e) {
      setErrors({ form: e instanceof Error ? `Could not save: ${e.message}` : "Could not save. Please try again." });
    } finally {
      setSaving(false);
    }
  };

  /** Budgets this save pushes past their alert level or over (in the month of the entry). */
  function budgetAlertsAfter(entryId: string, postings: PostingInput[], occurredOn: string) {
    const month = monthKey(occurredOn);
    const budgets = ledger.budgets ?? [];
    if (!budgets.some((b) => !b.deleted_at && monthKey(b.month) === month)) return [];
    const before = budgetMonth(month, budgets, ledger.categories, ledger.live, currency);
    const after = budgetMonth(month, budgets, ledger.categories, withEntry(ledger.live, entryId, postings, occurredOn, type), currency);
    return crossedBudgets(before, after);
  }

  if (occurrence && !rule) {
    return <p className="text-sm text-muted-foreground">This recurring transaction was deleted.</p>;
  }
  if (alreadyRecorded) {
    return <p className="text-sm text-muted-foreground">This one is already recorded. You can find it in Activity.</p>;
  }
  if (sourceId && !source) {
    return <p className="text-sm text-muted-foreground">This transaction was deleted.</p>;
  }
  if (editing && !f) {
    return <p className="text-sm text-muted-foreground">This kind of transaction cannot be edited here.</p>;
  }

  return (
    <div className="flex flex-col gap-5">
      {occurrence && rule && (
        <p className="-mb-1 rounded-xl bg-accent/60 px-3 py-2 text-sm">
          <span className="font-medium">{rule.description}</span>, due {formatDay(occurrence.date, "long")}. Change the amount if this one is different.
        </p>
      )}
      {!occurrence && <div role="tablist" aria-label="Transaction type" className="-mx-5 flex gap-2 overflow-x-auto px-5 pb-1 [scrollbar-width:none]">
        {QUICK_TYPES.map(({ type: t, label, icon: Icon }) => (
          <button
            key={t}
            role="tab"
            type="button"
            aria-selected={t === type}
            onClick={() => switchType(t)}
            className={cn(
              "flex h-9 shrink-0 items-center gap-1.5 rounded-full border px-3.5 text-sm font-medium text-muted-foreground transition-colors",
              t === type && "border-primary bg-primary text-primary-foreground",
            )}
          >
            <Icon className="size-4" /> {label}
          </button>
        ))}
      </div>}
      <p className="-mt-2 text-sm text-muted-foreground">{HELP[type]}</p>

      {missing ? (
        <div className="flex flex-col items-start gap-3 rounded-2xl border border-dashed p-5">
          <p className="text-sm">
            {missing === "card"
              ? "Add your credit card first."
              : missing === "second"
                ? "A transfer needs two accounts. Add another account first."
                : "Add a bank account or cash first."}
          </p>
          <Button size="sm" onClick={() => openAccount()}>
            <Plus /> Add account
          </Button>
        </div>
      ) : (
        <form
          className="flex flex-col gap-4"
          noValidate
          onSubmit={(e) => {
            e.preventDefault();
            void submit(false);
          }}
        >
          <AmountInput id="qa-amount" value={amount} onChange={setAmount} error={errors.amount} symbol={format.symbol} autoFocus={!editing} />

          {(type === "expense" || type === "transfer" || type === "card_payment") && (
            <Field id="qa-from" label={type === "transfer" ? "From" : "Paid from"} error={errors.fromAccountId}>
              <AccountSelect id="qa-from" accounts={cashLike} value={fromAccountId} onChange={setFrom} error={errors.fromAccountId} />
            </Field>
          )}
          {(type === "income" || type === "transfer") && (
            <Field id="qa-to" label={type === "transfer" ? "To" : "Received into"} error={errors.toAccountId}>
              <AccountSelect id="qa-to" accounts={cashLike} value={toAccountId} onChange={setTo} error={errors.toAccountId} />
            </Field>
          )}
          {needsCard && (
            <Field id="qa-card" label={type === "card_payment" ? "Card paid" : "Card"} error={errors.cardAccountId}>
              <AccountSelect id="qa-card" accounts={cards} value={cardAccountId} onChange={setCard} error={errors.cardAccountId} placeholder="Choose a card" />
            </Field>
          )}
          {hasCategory && (
            <div className="flex flex-col gap-1.5">
              <Field id="qa-category" label="Category" error={errors.categoryId}>
                <CategorySelect id="qa-category" categories={type === "income" ? incomeCats : expenseCats} value={categoryId} onChange={setCategory} error={errors.categoryId} />
              </Field>
              <NewCategoryInline key={type} ledger={ledger} kind={type === "income" ? "income" : "expense"} onCreated={setCategory} />
            </div>
          )}

          <div className="grid grid-cols-2 gap-3">
            <Field id="qa-date" label="Date" error={errors.date}>
              <Input id="qa-date" type="date" value={date} onChange={(e) => setDate(e.target.value)} aria-invalid={!!errors.date} />
            </Field>
            {type === "income" ? (
              <Field id="qa-source" label="Source" error={errors.source}>
                <Input id="qa-source" value={sourceName} maxLength={120} placeholder="e.g. Employer" onChange={(e) => setSourceName(e.target.value)} aria-invalid={!!errors.source} />
              </Field>
            ) : type === "expense" ? (
              <Field id="qa-method" label="Payment method" error={errors.paymentMethod}>
                <NativeSelect id="qa-method" value={paymentMethod} onChange={(e) => setMethod(e.target.value)}>
                  <option value="">Not set</option>
                  {Object.entries(PAYMENT_METHODS).map(([k, label]) => (
                    <option key={k} value={k}>{label}</option>
                  ))}
                </NativeSelect>
              </Field>
            ) : (
              <Field id="qa-desc" label="Description">
                <Input id="qa-desc" value={description} maxLength={200} placeholder={type === "transfer" ? "e.g. To savings" : "e.g. Groceries"} onChange={(e) => setDescription(e.target.value)} />
              </Field>
            )}
          </div>
          {date > today && <p className="-mt-2 text-xs text-muted-foreground">Future-dated: balances include it from that day.</p>}
          {(type === "income" || type === "expense") && (
            <Field id="qa-desc" label="Description">
              <Input id="qa-desc" value={description} maxLength={200} placeholder={type === "income" ? "e.g. November salary" : "e.g. Groceries"} onChange={(e) => setDescription(e.target.value)} />
            </Field>
          )}

          <button type="button" aria-expanded={more} onClick={() => setMore(!more)} className="flex items-center gap-1 self-start text-sm font-medium text-muted-foreground">
            <ChevronDown className={cn("size-4 transition-transform", more && "rotate-180")} />
            {takesReceipt ? "Notes and receipt" : "Reference and notes"}
          </button>
          {more && (
            <div className="flex flex-col gap-4">
              {(type === "transfer" || type === "card_payment") && (
                <Field id="qa-ref" label="Reference (optional)" error={errors.reference} hint="e.g. the bank's transaction ID">
                  <Input id="qa-ref" value={reference} maxLength={120} autoComplete="off" onChange={(e) => setReference(e.target.value)} aria-invalid={!!errors.reference} />
                </Field>
              )}
              <Field id="qa-notes" label="Notes (optional)">
                <Input id="qa-notes" value={notes} maxLength={2000} onChange={(e) => setNotes(e.target.value)} />
              </Field>
              {takesReceipt && (
                <div className="flex flex-col gap-1.5">
                  <p className="text-sm font-medium">Receipt (optional)</p>
                  <ReceiptPicker
                    saved={savedReceipts}
                    removed={removed}
                    onToggleRemove={(rid) => setRemoved((s) => { const n = new Set(s); if (n.has(rid)) n.delete(rid); else n.add(rid); return n; })}
                    drafts={drafts}
                    onDrafts={setDrafts}
                  />
                </div>
              )}
            </div>
          )}

          {errors.form && <p role="alert" className="rounded-xl bg-destructive/10 px-3 py-2 text-sm text-destructive">{errors.form}</p>}

          <div className="flex flex-col-reverse gap-2 pt-1 sm:flex-row sm:justify-end">
            {editing || occurrence ? (
              <Button type="button" variant="outline" disabled={saving} onClick={close}>Cancel</Button>
            ) : (
              <Button type="button" variant="outline" disabled={saving} onClick={() => void submit(true)}>
                Save and add another
              </Button>
            )}
            <Button type="submit" disabled={saving}>
              {saving && <Loader2 className="animate-spin" />} {editing ? "Save changes" : `Save ${ENTRY_LABELS[type].toLowerCase()}`}
            </Button>
          </div>
        </form>
      )}
    </div>
  );
}
