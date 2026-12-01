"use client";

import { Loader2 } from "lucide-react";
import { useMemo, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { formatMoney, parseAmount } from "@/domain/money";
import { accountBalances, displayBalance } from "@/domain/reports";
import type { LiveLedger } from "@/features/ledger/use-ledger";
import { useMoney } from "@/features/profile/use-money";
import { AmountInput, Field, Input } from "@/features/quick-add/fields";
import { useQuickAdd } from "@/features/quick-add/store";
import { useSync } from "@/features/sync/sync-provider";
import { prepareAdjustment } from "./prepare-account";

/** Set the balance to what the bank, wallet or card statement really shows. */
export function AdjustForm({ ledger, accountId }: { ledger: LiveLedger; accountId: string }) {
  const { write } = useSync();
  const { today, format } = useMoney();
  const close = useQuickAdd((s) => s.close);
  const account = ledger.accountsById.get(accountId);
  const [date, setDate] = useState(today);
  const current = useMemo(() => (account ? displayBalance(account, accountBalances(ledger.live, date).get(account.id) ?? 0) : 0), [account, ledger.live, date]);
  const [actual, setActual] = useState("");
  const [note, setNote] = useState("");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  if (!account) return <p className="text-sm text-muted-foreground">This account no longer exists.</p>;
  const isCard = account.kind === "credit_card";
  const parsed = actual.trim() ? parseAmount(actual, format.decimals) : null;
  const diff = parsed == null ? null : parsed - current;

  const submit = async () => {
    if (actual.trim() && parsed == null) return setErrors({ amount: "Enter an amount, for example 25,000." });
    const r = prepareAdjustment(account, current, parsed, date, ledger, note);
    if (!r.ok) return setErrors(r.errors);
    setErrors({});
    setSaving(true);
    try {
      await write(r.value.write);
      toast.success(`${account.name} corrected by ${formatMoney(r.value.difference, format)}`);
      close();
    } catch (e) {
      setErrors({ form: e instanceof Error ? `Could not save: ${e.message}` : "Could not save. Please try again." });
    } finally {
      setSaving(false);
    }
  };

  return (
    <form className="flex flex-col gap-4" noValidate onSubmit={(e) => { e.preventDefault(); void submit(); }}>
      <p className="text-sm text-muted-foreground">
        {isCard ? "Owed" : "Balance"} in BudgetBook on this date: <span className="font-semibold text-foreground tabular-nums">{formatMoney(current, format)}</span>.
        Enter what your {isCard ? "card statement" : "bank or wallet"} really shows. The difference is recorded as a correction, not as income or spending.
      </p>
      <div className="flex flex-col gap-1.5">
        <p className="text-sm font-medium">{isCard ? "Actual amount owed" : "Actual balance"}</p>
        <AmountInput id="adj-amount" value={actual} onChange={setActual} error={errors.amount} symbol={format.symbol} autoFocus />
        {diff != null && diff !== 0 && (
          <p className="text-sm text-muted-foreground">Correction: <span className="font-medium text-foreground tabular-nums">{diff > 0 ? "+" : ""}{formatMoney(diff, format)}</span></p>
        )}
      </div>
      <Field id="adj-date" label="Date" error={errors.date}>
        <Input id="adj-date" type="date" value={date} max={today} onChange={(e) => setDate(e.target.value)} />
      </Field>
      <Field id="adj-note" label="Reason (optional)">
        <Input id="adj-note" value={note} maxLength={2000} placeholder="e.g. Bank charges I missed" onChange={(e) => setNote(e.target.value)} />
      </Field>
      {errors.form && <p role="alert" className="rounded-xl bg-destructive/10 px-3 py-2 text-sm text-destructive">{errors.form}</p>}
      <div className="flex flex-col-reverse gap-2 pt-1 sm:flex-row sm:justify-end">
        <Button type="button" variant="outline" onClick={close}>Cancel</Button>
        <Button type="submit" disabled={saving}>{saving && <Loader2 className="animate-spin" />} Save correction</Button>
      </div>
    </form>
  );
}
