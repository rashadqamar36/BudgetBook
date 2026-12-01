"use client";

import { Check, Loader2, ShieldCheck } from "lucide-react";
import { useMemo, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { NativeSelect } from "@/components/ui/native-select";
import { hasTransactions, openingEntry } from "@/domain/accounts";
import { minorToInput, parseAmount } from "@/domain/money";
import { accountClassOf } from "@/domain/types";
import type { LiveLedger } from "@/features/ledger/use-ledger";
import { useMoney } from "@/features/profile/use-money";
import { AmountInput, Field, Input } from "@/features/quick-add/fields";
import { useQuickAdd } from "@/features/quick-add/store";
import { useSync } from "@/features/sync/sync-provider";
import { cn } from "@/lib/utils";
import { ACCOUNT_COLORS, ACCOUNT_ICON_CHOICES, DEFAULT_ICON, KIND_LABELS, NETWORK_LABELS } from "./appearance";
import { EDITABLE_KINDS, NETWORKS, prepareAccountSave, type EditableKind } from "./prepare-account";

function dayValue(v: string): number | null {
  return /^\d{1,2}$/.test(v) ? Number(v) : null;
}

/** Add or edit a bank account, cash wallet, other account or credit card. */
export function AccountForm({ ledger, accountId }: { ledger: LiveLedger; accountId?: string }) {
  const { write } = useSync();
  const { currency: baseCurrency, today, format } = useMoney();
  const { openEntry, close } = useQuickAdd();

  const existing = accountId ? ledger.accountsById.get(accountId) ?? null : null;
  const card = existing ? (ledger.cards ?? []).find((c) => c.id === existing.id && !c.deleted_at) ?? null : null;
  const opening = useMemo(() => (existing ? openingEntry(existing.id, ledger.entries, ledger.postings) : null), [existing, ledger.entries, ledger.postings]);
  const locked = existing ? hasTransactions(existing.id, ledger.entries, ledger.postings) : false;
  const liabilitySign = existing && accountClassOf(existing.kind) === "liability" ? -1 : 1;

  const [kind, setKind] = useState<EditableKind>((existing?.kind as EditableKind) ?? "bank");
  const [name, setName] = useState(existing?.name ?? "");
  const [institution, setInstitution] = useState(existing?.institution_name ?? "");
  const [last4, setLast4] = useState(existing?.number_last4 ?? "");
  const [balance, setBalance] = useState(opening ? minorToInput(liabilitySign * opening.amount, format.decimals) : "");
  const [openingDate, setOpeningDate] = useState(opening?.entry.occurred_on ?? existing?.opening_date ?? today);
  const [color, setColor] = useState<string | null>(existing?.color ?? null);
  const [icon, setIcon] = useState<string | null>(existing?.icon ?? null);
  const [notes, setNotes] = useState(existing?.notes ?? "");
  const [cardName, setCardName] = useState(card?.card_name ?? "");
  const [network, setNetwork] = useState(card?.network ?? "");
  const [limit, setLimit] = useState(card?.credit_limit ? minorToInput(card.credit_limit, format.decimals) : "");
  const [statementDay, setStatementDay] = useState(card ? String(card.statement_day) : "");
  const [dueDay, setDueDay] = useState(card?.due_day ? String(card.due_day) : "");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const isCard = kind === "credit_card";
  const shownIcon = icon ?? DEFAULT_ICON[kind];

  const submit = async () => {
    const openingBalance = balance.trim() ? parseAmount(balance, format.decimals) : null;
    const creditLimit = limit.trim() ? parseAmount(limit, format.decimals) : null;
    const local: Record<string, string> = {};
    if (balance.trim() && openingBalance == null) local.openingBalance = "Enter an amount, for example 25,000.";
    if (limit.trim() && creditLimit == null) local.creditLimit = "Enter an amount, for example 200,000.";
    const result = prepareAccountSave(
      {
        kind, name, institution, last4, currency: existing?.currency ?? baseCurrency, openingDate, openingBalance, color, icon, notes,
        cardName, network: network || null, creditLimit, statementDay: dayValue(statementDay), dueDay: dayValue(dueDay),
      },
      existing ? { ...existing, card } : null,
      ledger,
    );
    if (Object.keys(local).length || !result.ok) {
      setErrors({ ...(result.ok ? {} : result.errors), ...local });
      return;
    }
    setErrors({});
    setSaving(true);
    try {
      for (const w of result.value.writes) await write(w);
      if (existing) {
        toast.success(result.value.writes.length ? `${name.trim()} updated` : "Nothing changed");
        close();
      } else {
        toast.success(`${name.trim()} added`);
        // Straight on to the first transaction now there is somewhere to put it.
        openEntry(isCard ? "card_purchase" : "expense", isCard ? { cardAccountId: result.value.id } : { fromAccountId: result.value.id });
      }
    } catch (e) {
      setErrors({ form: e instanceof Error ? `Could not save: ${e.message}` : "Could not save. Please try again." });
    } finally {
      setSaving(false);
    }
  };

  const kindChoices = existing
    ? locked
      ? [existing.kind as EditableKind]
      : EDITABLE_KINDS.filter((k) => (k === "credit_card") === (existing.kind === "credit_card"))
    : EDITABLE_KINDS;

  return (
    <form
      className="flex flex-col gap-4"
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
      <Field id="acc-kind" label="Type" error={errors.kind} hint={existing && locked ? "The type is fixed once an account has transactions." : undefined}>
        <NativeSelect id="acc-kind" value={kind} disabled={kindChoices.length === 1} onChange={(e) => setKind(e.target.value as EditableKind)}>
          {kindChoices.map((k) => (
            <option key={k} value={k}>{KIND_LABELS[k]}</option>
          ))}
        </NativeSelect>
      </Field>
      <Field id="acc-name" label={isCard ? "Name" : "Account title"} error={errors.name}>
        <Input id="acc-name" value={name} maxLength={80} placeholder={isCard ? "e.g. HBL Visa" : kind === "cash" ? "e.g. Wallet" : kind === "other_asset" ? "e.g. JazzCash" : "e.g. Meezan current"} onChange={(e) => setName(e.target.value)} aria-invalid={!!errors.name} />
      </Field>
      {kind !== "cash" && (
        <div className="grid grid-cols-2 gap-3">
          <Field id="acc-inst" label="Bank name (optional)">
            <Input id="acc-inst" value={institution} maxLength={80} onChange={(e) => setInstitution(e.target.value)} />
          </Field>
          <Field id="acc-last4" label="Last 4 digits (optional)" error={errors.last4}>
            <Input id="acc-last4" value={last4} inputMode="numeric" maxLength={4} autoComplete="off" onChange={(e) => setLast4(e.target.value.replace(/\D/g, ""))} aria-invalid={!!errors.last4} />
          </Field>
        </div>
      )}

      {isCard && (
        <div className="grid grid-cols-2 gap-3">
          <Field id="acc-cardname" label="Card name (optional)">
            <Input id="acc-cardname" value={cardName} maxLength={80} placeholder="e.g. Platinum" onChange={(e) => setCardName(e.target.value)} />
          </Field>
          <Field id="acc-network" label="Card type" error={errors.network}>
            <NativeSelect id="acc-network" value={network} onChange={(e) => setNetwork(e.target.value)}>
              <option value="">Not set</option>
              {NETWORKS.map((n) => (
                <option key={n} value={n}>{NETWORK_LABELS[n]}</option>
              ))}
            </NativeSelect>
          </Field>
        </div>
      )}

      <div className="flex flex-col gap-1.5">
        <p className="text-sm font-medium">{isCard ? "Amount owed at the start" : "Opening balance"}</p>
        <AmountInput id="acc-balance" value={balance} onChange={setBalance} error={errors.openingBalance} symbol={format.symbol} />
      </div>
      <Field id="acc-date" label="On" error={errors.openingDate} hint="Your transactions from this date onwards build the current balance.">
        <Input id="acc-date" type="date" value={openingDate} max={today} onChange={(e) => setOpeningDate(e.target.value)} aria-invalid={!!errors.openingDate} />
      </Field>

      {isCard && (
        <>
          <Field id="acc-limit" label="Credit limit (optional)" error={errors.creditLimit}>
            <Input id="acc-limit" value={limit} inputMode="decimal" placeholder="0.00" onChange={(e) => setLimit(e.target.value)} aria-invalid={!!errors.creditLimit} />
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field id="acc-stmt" label="Billing (statement) day" error={errors.statementDay}>
              <Input id="acc-stmt" value={statementDay} inputMode="numeric" maxLength={2} placeholder="e.g. 20" onChange={(e) => setStatementDay(e.target.value.replace(/\D/g, ""))} aria-invalid={!!errors.statementDay} />
            </Field>
            <Field id="acc-due" label="Payment due day" error={errors.dueDay}>
              <Input id="acc-due" value={dueDay} inputMode="numeric" maxLength={2} placeholder="e.g. 10" onChange={(e) => setDueDay(e.target.value.replace(/\D/g, ""))} aria-invalid={!!errors.dueDay} />
            </Field>
          </div>
        </>
      )}

      <fieldset className="flex flex-col gap-2">
        <legend className="mb-1.5 text-sm font-medium">Colour</legend>
        <div className="flex flex-wrap gap-2">
          <button type="button" onClick={() => setColor(null)} aria-pressed={color == null} aria-label="No colour"
            className={cn("grid size-9 place-items-center rounded-full border-2 border-dashed text-muted-foreground", color == null && "ring-2 ring-ring ring-offset-2 ring-offset-card")}>
            {color == null && <Check className="size-4" />}
          </button>
          {ACCOUNT_COLORS.map((c) => (
            <button key={c} type="button" onClick={() => setColor(c)} aria-pressed={color === c} aria-label={`Colour ${c}`}
              className={cn("grid size-9 place-items-center rounded-full text-white", color === c && "ring-2 ring-ring ring-offset-2 ring-offset-card")} style={{ background: c }}>
              {color === c && <Check className="size-4" />}
            </button>
          ))}
        </div>
      </fieldset>

      <fieldset className="flex flex-col gap-2">
        <legend className="mb-1.5 text-sm font-medium">Icon</legend>
        <div className="flex flex-wrap gap-2">
          {Object.entries(ACCOUNT_ICON_CHOICES).map(([key, Icon]) => (
            <button key={key} type="button" onClick={() => setIcon(key)} aria-pressed={shownIcon === key} aria-label={`Icon ${key.replace("-", " ")}`}
              className={cn("grid size-10 place-items-center rounded-xl border text-muted-foreground", shownIcon === key && "border-primary bg-accent text-accent-foreground")}>
              <Icon className="size-5" />
            </button>
          ))}
        </div>
      </fieldset>

      <Field id="acc-notes" label="Notes (optional)" error={errors.notes}>
        <Input id="acc-notes" value={notes} maxLength={1000} onChange={(e) => setNotes(e.target.value)} />
      </Field>

      <p className="flex items-start gap-2 text-xs text-muted-foreground">
        <ShieldCheck className="mt-0.5 size-3.5 shrink-0" />
        Only the last 4 digits are ever stored. Never enter full account or card numbers, PINs, CVVs or banking passwords.
      </p>

      {errors.form && <p role="alert" className="rounded-xl bg-destructive/10 px-3 py-2 text-sm text-destructive">{errors.form}</p>}

      <div className="flex flex-col-reverse gap-2 pt-1 sm:flex-row sm:justify-end">
        <Button type="button" variant="outline" onClick={close}>Cancel</Button>
        <Button type="submit" disabled={saving}>
          {saving && <Loader2 className="animate-spin" />} {existing ? "Save changes" : "Add account"}
        </Button>
      </div>
    </form>
  );
}
