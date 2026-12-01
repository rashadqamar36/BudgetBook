"use client";

import { Loader2, ShieldCheck } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { NativeSelect } from "@/components/ui/native-select";
import { parseAmount } from "@/domain/money";
import type { LiveLedger } from "@/features/ledger/use-ledger";
import { useMoney } from "@/features/profile/use-money";
import { useSync } from "@/features/sync/sync-provider";
import { AmountInput, Field, Input } from "./fields";
import { prepareAccount, type NewAccountKind } from "./prepare";
import { useQuickAdd } from "./store";

const KINDS: { kind: NewAccountKind; label: string }[] = [
  { kind: "bank", label: "Bank account" },
  { kind: "savings", label: "Savings account" },
  { kind: "current", label: "Current account" },
  { kind: "cash", label: "Cash" },
  { kind: "credit_card", label: "Credit card" },
];

function dayValue(v: string): number | null {
  return /^\d{1,2}$/.test(v) ? Number(v) : null;
}

/**
 * A quick way to add the accounts the dashboard needs. Editing, archiving and
 * loans come with the full Accounts screen.
 */
export function AccountForm({ ledger }: { ledger: LiveLedger }) {
  const { write } = useSync();
  const { currency, today, format } = useMoney();
  const { openEntry, close } = useQuickAdd();
  const [kind, setKind] = useState<NewAccountKind>("bank");
  const [name, setName] = useState("");
  const [institution, setInstitution] = useState("");
  const [last4, setLast4] = useState("");
  const [balance, setBalance] = useState("");
  const [openingDate, setOpeningDate] = useState(today);
  const [limit, setLimit] = useState("");
  const [statementDay, setStatementDay] = useState("");
  const [dueDay, setDueDay] = useState("");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const isCard = kind === "credit_card";

  const submit = async () => {
    const opening = balance.trim() ? parseAmount(balance, format.decimals) : null;
    const creditLimit = limit.trim() ? parseAmount(limit, format.decimals) : null;
    const local: Record<string, string> = {};
    if (balance.trim() && opening == null) local.openingBalance = "Enter an amount, for example 25,000.";
    if (limit.trim() && creditLimit == null) local.creditLimit = "Enter an amount, for example 200,000.";
    const result = prepareAccount(
      { kind, name, institution, last4, currency, openingDate, openingBalance: opening, creditLimit, statementDay: dayValue(statementDay), dueDay: dayValue(dueDay) },
      ledger.equityAccountId,
      ledger.accounts,
    );
    if (Object.keys(local).length || !result.ok) {
      setErrors({ ...(result.ok ? {} : result.errors), ...local });
      return;
    }
    setErrors({});
    setSaving(true);
    try {
      for (const w of result.value.writes) await write(w);
      toast.success(`${name.trim()} added`);
      // Straight on to the first transaction once there is somewhere to put it.
      openEntry(isCard ? "card_purchase" : "expense");
    } catch (e) {
      setErrors({ form: e instanceof Error ? `Could not save: ${e.message}` : "Could not save. Please try again." });
    } finally {
      setSaving(false);
    }
  };

  return (
    <form
      className="flex flex-col gap-4"
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
      <Field id="acc-kind" label="Type">
        <NativeSelect id="acc-kind" value={kind} onChange={(e) => setKind(e.target.value as NewAccountKind)}>
          {KINDS.map((k) => (
            <option key={k.kind} value={k.kind}>{k.label}</option>
          ))}
        </NativeSelect>
      </Field>
      <Field id="acc-name" label="Name" error={errors.name}>
        <Input id="acc-name" value={name} maxLength={80} placeholder={isCard ? "e.g. HBL Visa" : kind === "cash" ? "e.g. Wallet" : "e.g. Meezan current"} onChange={(e) => setName(e.target.value)} aria-invalid={!!errors.name} />
      </Field>
      {kind !== "cash" && (
        <div className="grid grid-cols-2 gap-3">
          <Field id="acc-inst" label="Bank (optional)">
            <Input id="acc-inst" value={institution} maxLength={80} onChange={(e) => setInstitution(e.target.value)} />
          </Field>
          <Field id="acc-last4" label="Last 4 digits (optional)" error={errors.last4}>
            <Input id="acc-last4" value={last4} inputMode="numeric" maxLength={4} autoComplete="off" onChange={(e) => setLast4(e.target.value.replace(/\D/g, ""))} aria-invalid={!!errors.last4} />
          </Field>
        </div>
      )}

      <div className="flex flex-col gap-1.5">
        <p className="text-sm font-medium">{isCard ? "Amount owed now" : "Balance now"}</p>
        <AmountInput id="acc-balance" value={balance} onChange={setBalance} error={errors.openingBalance} symbol={format.symbol} />
      </div>
      <Field id="acc-date" label="As of" error={errors.openingDate} hint="The starting balance is recorded on this date.">
        <Input id="acc-date" type="date" value={openingDate} max={today} onChange={(e) => setOpeningDate(e.target.value)} aria-invalid={!!errors.openingDate} />
      </Field>

      {isCard && (
        <>
          <Field id="acc-limit" label="Credit limit (optional)" error={errors.creditLimit}>
            <Input id="acc-limit" value={limit} inputMode="decimal" placeholder="0.00" onChange={(e) => setLimit(e.target.value)} aria-invalid={!!errors.creditLimit} />
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field id="acc-stmt" label="Statement day" error={errors.statementDay}>
              <Input id="acc-stmt" value={statementDay} inputMode="numeric" maxLength={2} placeholder="e.g. 20" onChange={(e) => setStatementDay(e.target.value.replace(/\D/g, ""))} aria-invalid={!!errors.statementDay} />
            </Field>
            <Field id="acc-due" label="Payment due day" error={errors.dueDay}>
              <Input id="acc-due" value={dueDay} inputMode="numeric" maxLength={2} placeholder="e.g. 10" onChange={(e) => setDueDay(e.target.value.replace(/\D/g, ""))} aria-invalid={!!errors.dueDay} />
            </Field>
          </div>
        </>
      )}

      <p className="flex items-start gap-2 text-xs text-muted-foreground">
        <ShieldCheck className="mt-0.5 size-3.5 shrink-0" />
        Only the last 4 digits are ever stored. Never enter full account or card numbers, PINs, CVVs or banking passwords.
      </p>

      {errors.form && <p role="alert" className="rounded-xl bg-destructive/10 px-3 py-2 text-sm text-destructive">{errors.form}</p>}

      <div className="flex flex-col-reverse gap-2 pt-1 sm:flex-row sm:justify-end">
        <Button type="button" variant="outline" onClick={close}>Cancel</Button>
        <Button type="submit" disabled={saving}>
          {saving && <Loader2 className="animate-spin" />} Add account
        </Button>
      </div>
    </form>
  );
}
