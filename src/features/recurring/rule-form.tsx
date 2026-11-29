"use client";

import { Loader2, Pause, Play, Trash2 } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { NativeSelect } from "@/components/ui/native-select";
import { minorToInput, parseAmount } from "@/domain/money";
import { formatDay, isIsoDate } from "@/domain/periods";
import { describeSchedule, FREQ_LABELS } from "@/domain/recurring";
import { isCashLike } from "@/domain/reports";
import { PAYMENT_METHODS } from "@/domain/transactions";
import type { RecurrenceFreq } from "@/domain/types";
import type { LiveLedger } from "@/features/ledger/use-ledger";
import { useMoney } from "@/features/profile/use-money";
import { QUICK_TYPES } from "@/features/quick-add/entry-form";
import { AccountSelect, AmountInput, CategorySelect, Field, Input } from "@/features/quick-add/fields";
import { useQuickAdd, type QuickAddType } from "@/features/quick-add/store";
import { useSync } from "@/features/sync/sync-provider";
import { cn } from "@/lib/utils";
import { MAX_INTERVAL, preparePause, prepareRuleDelete, prepareRuleSave, ruleEntryFields } from "./prepare-recurring";

const FREQS: RecurrenceFreq[] = ["daily", "weekly", "monthly", "yearly"];

/** Add or edit a recurring transaction: what it records, how often, and whether the app records it or reminds you. */
export function RuleForm({ ledger, ruleId }: { ledger: LiveLedger; ruleId?: string }) {
  const { write } = useSync();
  const close = useQuickAdd((s) => s.close);
  const { today, format } = useMoney();
  const existing = ruleId ? (ledger.rules ?? []).find((r) => r.id === ruleId && !r.deleted_at) ?? null : null;
  const f = existing ? ruleEntryFields(existing) : null;

  const keep = new Set([f?.fromAccountId, f?.toAccountId, f?.cardAccountId, f?.categoryId].filter((x): x is string => !!x));
  const usable = <T extends { id: string; deleted_at: string | null; archived_at: string | null }>(rows: T[]) => rows.filter((r) => keep.has(r.id) || (!r.deleted_at && !r.archived_at));
  const accounts = usable(ledger.accounts).filter((a) => !a.is_system).sort((a, b) => a.sort_order - b.sort_order || a.name.localeCompare(b.name));
  const cashLike = accounts.filter((a) => isCashLike(a.kind));
  const cards = accounts.filter((a) => a.kind === "credit_card");
  const categories = usable(ledger.categories).sort((a, b) => a.sort_order - b.sort_order || a.name.localeCompare(b.name));

  const [type, setType] = useState<QuickAddType>(f?.type ?? "expense");
  const [name, setName] = useState(existing?.description ?? "");
  const [amount, setAmount] = useState(f?.amount ? minorToInput(f.amount, format.decimals) : "");
  const [fromAccountId, setFrom] = useState(f?.fromAccountId ?? cashLike[0]?.id ?? "");
  const [toAccountId, setTo] = useState(f?.toAccountId ?? (type === "transfer" ? cashLike[1]?.id : cashLike[0]?.id) ?? "");
  const [cardAccountId, setCard] = useState(f?.cardAccountId ?? cards[0]?.id ?? "");
  const [categoryId, setCategory] = useState(f?.categoryId ?? "");
  const [paymentMethod, setMethod] = useState(existing?.template.payment_method ?? "");
  const [sourceName, setSourceName] = useState(existing?.template.payee_or_source ?? "");
  const [freq, setFreq] = useState<RecurrenceFreq>(existing?.freq ?? "monthly");
  const [interval, setEvery] = useState(String(existing?.interval_count ?? 1));
  const [startDate, setStartDate] = useState(existing?.start_date ?? today);
  const [monthDay, setMonthDay] = useState(String(existing?.by_month_day ?? Number(today.slice(8, 10))));
  const [endDate, setEndDate] = useState(existing?.end_date ?? "");
  const [mode, setMode] = useState<"auto" | "remind">(existing?.mode ?? "remind");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);

  const hasCategory = type === "expense" || type === "income" || type === "card_purchase";
  const needsCard = type === "card_purchase" || type === "card_payment";
  const input = {
    entry: { type, amount: parseAmount(amount, format.decimals), fromAccountId, toAccountId, cardAccountId, categoryId, paymentMethod, source: sourceName },
    name,
    freq,
    interval: Number(interval),
    monthDay: freq === "monthly" ? Number(monthDay) : null,
    startDate,
    endDate: endDate || null,
    mode,
  };
  const preview = isIsoDate(startDate) && Number(interval) >= 1
    ? (() => {
        const r = prepareRuleSave(input, existing, ledger, today);
        const sched = { freq, interval_count: Number(interval), by_month_day: input.monthDay, start_date: startDate, end_date: input.endDate };
        return { text: describeSchedule(sched), next: r.ok ? r.value.firstDue : null };
      })()
    : null;

  const run = async (writes: Parameters<typeof write>[0][], message: string) => {
    setSaving(true);
    try {
      for (const w of writes) await write(w);
      toast.success(message);
      close();
    } catch (e) {
      setErrors({ form: e instanceof Error ? `Could not save: ${e.message}` : "Could not save. Please try again." });
    } finally {
      setSaving(false);
    }
  };

  const submit = () => {
    const result = prepareRuleSave(input, existing, ledger, today);
    if (!result.ok) return setErrors(result.errors);
    setErrors({});
    if (!result.value.write) {
      close();
      return toast.success("Nothing changed");
    }
    const next = result.value.firstDue ? `Next: ${formatDay(result.value.firstDue, "long")}` : "No more dates";
    void run([result.value.write], existing ? `${name.trim()} updated. ${next}` : `${name.trim()} added. ${next}`);
  };

  return (
    <form className="flex flex-col gap-4" noValidate onSubmit={(e) => { e.preventDefault(); submit(); }}>
      <Field id="rule-name" label="Name" error={errors.name}>
        <Input id="rule-name" value={name} maxLength={120} placeholder="e.g. Rent, Internet, Salary" onChange={(e) => setName(e.target.value)} aria-invalid={!!errors.name} autoFocus={!existing} />
      </Field>

      <div role="tablist" aria-label="Transaction type" className="-mx-5 flex gap-2 overflow-x-auto px-5 pb-1 [scrollbar-width:none]">
        {QUICK_TYPES.map(({ type: t, label, icon: Icon }) => (
          <button key={t} role="tab" type="button" aria-selected={t === type} onClick={() => setType(t)}
            className={cn("flex h-9 shrink-0 items-center gap-1.5 rounded-full border px-3.5 text-sm font-medium text-muted-foreground transition-colors", t === type && "border-primary bg-primary text-primary-foreground")}>
            <Icon className="size-4" /> {label}
          </button>
        ))}
      </div>

      <AmountInput id="rule-amount" value={amount} onChange={setAmount} error={errors.amount} symbol={format.symbol} />
      <p className="-mt-2 text-xs text-muted-foreground">For bills that change, such as electricity, use a typical amount. You can change it each time you record it.</p>

      {(type === "expense" || type === "transfer" || type === "card_payment") && (
        <Field id="rule-from" label={type === "transfer" ? "From" : "Paid from"} error={errors.fromAccountId}>
          <AccountSelect id="rule-from" accounts={cashLike} value={fromAccountId} onChange={setFrom} error={errors.fromAccountId} />
        </Field>
      )}
      {(type === "income" || type === "transfer") && (
        <Field id="rule-to" label={type === "transfer" ? "To" : "Received into"} error={errors.toAccountId}>
          <AccountSelect id="rule-to" accounts={cashLike} value={toAccountId} onChange={setTo} error={errors.toAccountId} />
        </Field>
      )}
      {needsCard && (
        <Field id="rule-card" label={type === "card_payment" ? "Card paid" : "Card"} error={errors.cardAccountId}>
          <AccountSelect id="rule-card" accounts={cards} value={cardAccountId} onChange={setCard} error={errors.cardAccountId} placeholder="Choose a card" />
        </Field>
      )}
      {hasCategory && (
        <Field id="rule-category" label="Category" error={errors.categoryId}>
          <CategorySelect id="rule-category" categories={categories.filter((c) => c.kind === (type === "income" ? "income" : "expense"))} value={categoryId} onChange={setCategory} error={errors.categoryId} />
        </Field>
      )}
      {type === "expense" && (
        <Field id="rule-method" label="Payment method">
          <NativeSelect id="rule-method" value={paymentMethod} onChange={(e) => setMethod(e.target.value)}>
            <option value="">Not set</option>
            {Object.entries(PAYMENT_METHODS).map(([k, label]) => <option key={k} value={k}>{label}</option>)}
          </NativeSelect>
        </Field>
      )}
      {type === "income" && (
        <Field id="rule-source" label="Source (optional)" error={errors.source}>
          <Input id="rule-source" value={sourceName} maxLength={120} placeholder="e.g. Employer" onChange={(e) => setSourceName(e.target.value)} />
        </Field>
      )}

      <fieldset className="flex flex-col gap-3 rounded-2xl border p-4">
        <legend className="px-1 text-sm font-medium">Repeats</legend>
        <div className="grid grid-cols-2 gap-3">
          <Field id="rule-freq" label="How often">
            <NativeSelect id="rule-freq" value={freq} onChange={(e) => { setFreq(e.target.value as RecurrenceFreq); setEvery("1"); }}>
              {FREQS.map((x) => <option key={x} value={x}>{FREQ_LABELS[x].adverb}</option>)}
            </NativeSelect>
          </Field>
          <Field id="rule-interval" label={`Every how many ${FREQ_LABELS[freq].many}`} error={errors.interval}>
            <Input id="rule-interval" type="number" inputMode="numeric" min={1} max={MAX_INTERVAL[freq]} value={interval} onChange={(e) => setEvery(e.target.value)} aria-invalid={!!errors.interval} />
          </Field>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <Field id="rule-start" label="First date" error={errors.startDate}>
            <Input id="rule-start" type="date" value={startDate} onChange={(e) => { setStartDate(e.target.value); if (isIsoDate(e.target.value)) setMonthDay(String(Number(e.target.value.slice(8, 10)))); }} aria-invalid={!!errors.startDate} />
          </Field>
          {freq === "monthly" ? (
            <Field id="rule-day" label="Day of the month" error={errors.monthDay}>
              <NativeSelect id="rule-day" value={monthDay} onChange={(e) => setMonthDay(e.target.value)}>
                {Array.from({ length: 31 }, (_, i) => i + 1).map((d) => <option key={d} value={d}>{d}</option>)}
              </NativeSelect>
            </Field>
          ) : (
            <Field id="rule-end" label="Ends (optional)" error={errors.endDate}>
              <Input id="rule-end" type="date" value={endDate} min={startDate} onChange={(e) => setEndDate(e.target.value)} aria-invalid={!!errors.endDate} />
            </Field>
          )}
        </div>
        {freq === "monthly" && (
          <Field id="rule-end" label="Ends (optional)" error={errors.endDate} hint="Leave empty to keep going. For a loan, the last instalment date.">
            <Input id="rule-end" type="date" value={endDate} min={startDate} onChange={(e) => setEndDate(e.target.value)} aria-invalid={!!errors.endDate} />
          </Field>
        )}
        {preview && (
          <p className="text-sm text-muted-foreground" data-testid="rule-preview">
            {preview.text}. {preview.next ? <>Next: <span className="font-medium text-foreground">{formatDay(preview.next, "long")}</span></> : "No dates left."}
          </p>
        )}
      </fieldset>

      <fieldset className="flex flex-col gap-2">
        <legend className="mb-1.5 text-sm font-medium">When it is due</legend>
        <div role="radiogroup" aria-label="When it is due" className="grid gap-2">
          {([
            ["remind", "Remind me", "Shows as due; you check the amount and record it. Best for bills that change."],
            ["auto", "Record it for me", "Recorded on the day, with this amount. Best for fixed salary, rent and subscriptions."],
          ] as const).map(([m, label, help]) => (
            <button key={m} type="button" role="radio" aria-checked={mode === m} onClick={() => setMode(m)}
              className={cn("flex flex-col items-start gap-0.5 rounded-xl border px-3.5 py-3 text-left", mode === m && "border-primary bg-primary/5")}>
              <span className="text-sm font-medium">{label}</span>
              <span className="text-xs text-muted-foreground">{help}</span>
            </button>
          ))}
        </div>
      </fieldset>

      {errors.form && <p role="alert" className="rounded-xl bg-destructive/10 px-3 py-2 text-sm text-destructive">{errors.form}</p>}

      <div className="flex flex-col-reverse gap-2 pt-1 sm:flex-row sm:justify-end">
        <Button type="button" variant="outline" onClick={close}>Cancel</Button>
        <Button type="submit" disabled={saving}>
          {saving && <Loader2 className="animate-spin" />} {existing ? "Save changes" : "Add recurring"}
        </Button>
      </div>

      {existing && (
        <div className="flex flex-col gap-2 border-t pt-4">
          <div className="flex flex-wrap gap-2">
            <Button type="button" variant="outline" size="sm" disabled={saving}
              onClick={() => void run([preparePause(existing, !existing.paused_at, ledger, today)], existing.paused_at ? `${existing.description} resumed` : `${existing.description} paused`)}>
              {existing.paused_at ? <><Play /> Resume</> : <><Pause /> Pause</>}
            </Button>
            {!confirmDelete && (
              <Button type="button" variant="outline" size="sm" disabled={saving} onClick={() => setConfirmDelete(true)}>
                <Trash2 /> Delete
              </Button>
            )}
          </div>
          {confirmDelete && (
            <div role="alertdialog" aria-label="Delete recurring transaction" className="flex flex-col gap-2 rounded-xl border border-destructive/40 p-3">
              <p className="text-sm">Delete {existing.description}? Transactions it already recorded stay in your history.</p>
              <div className="flex gap-2">
                <Button type="button" size="sm" variant="destructive" disabled={saving} onClick={() => void run([prepareRuleDelete(existing)], `${existing.description} deleted`)}>
                  Delete recurring
                </Button>
                <Button type="button" size="sm" variant="outline" onClick={() => setConfirmDelete(false)}>Keep it</Button>
              </div>
            </div>
          )}
          <p className="text-xs text-muted-foreground">{existing.paused_at ? "Paused: nothing is recorded or reminded until you resume." : "Pausing stops it until you resume. Resuming continues from that day."}</p>
        </div>
      )}
    </form>
  );
}
