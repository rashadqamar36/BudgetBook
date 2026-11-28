"use client";

import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import { maskedNumber } from "@/domain/accounts";
import type { Account, Category } from "@/domain/types";

export function Field({ id, label, error, hint, children }: { id: string; label: string; error?: string; hint?: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-1.5">
      <Label htmlFor={id}>{label}</Label>
      {children}
      {error ? (
        <p id={`${id}-error`} role="alert" className="text-sm text-destructive">{error}</p>
      ) : hint ? (
        <p className="text-xs text-muted-foreground">{hint}</p>
      ) : null}
    </div>
  );
}

/** Big, thumb-friendly amount entry with the decimal keypad on phones. */
export function AmountInput({ id, value, onChange, error, symbol, autoFocus }: { id: string; value: string; onChange: (v: string) => void; error?: string; symbol: string; autoFocus?: boolean }) {
  return (
    <div className="flex flex-col gap-1.5">
      <Label htmlFor={id} className="sr-only">Amount</Label>
      <div className="flex items-baseline gap-2 rounded-2xl bg-secondary px-4 py-3 focus-within:ring-[3px] focus-within:ring-ring/40">
        <span className="text-lg font-medium text-muted-foreground">{symbol}</span>
        <input
          id={id}
          inputMode="decimal"
          autoComplete="off"
          placeholder="0.00"
          value={value}
          autoFocus={autoFocus}
          onChange={(e) => onChange(e.target.value.replace(/[^\d.,]/g, ""))}
          aria-invalid={!!error}
          aria-describedby={error ? `${id}-error` : undefined}
          className="w-full min-w-0 bg-transparent text-3xl font-semibold tracking-tight tabular-nums outline-none placeholder:text-muted-foreground/50"
        />
      </div>
      {error && <p id={`${id}-error`} role="alert" className="text-sm text-destructive">{error}</p>}
    </div>
  );
}

export function AccountSelect({ id, accounts, value, onChange, error, placeholder = "Choose an account" }: { id: string; accounts: Account[]; value: string; onChange: (v: string) => void; error?: string; placeholder?: string }) {
  return (
    <NativeSelect id={id} value={value} onChange={(e) => onChange(e.target.value)} aria-invalid={!!error} aria-describedby={error ? `${id}-error` : undefined}>
      <option value="" disabled>{placeholder}</option>
      {accounts.map((a) => (
        <option key={a.id} value={a.id}>
          {a.name}{a.number_last4 ? ` ${maskedNumber(a.number_last4)}` : ""}
        </option>
      ))}
    </NativeSelect>
  );
}

/** Categories of one kind, subcategories grouped under their parent. */
export function CategorySelect({ id, categories, value, onChange, error }: { id: string; categories: Category[]; value: string; onChange: (v: string) => void; error?: string }) {
  const tops = categories.filter((c) => !c.parent_id || !categories.some((p) => p.id === c.parent_id));
  const children = (pid: string) => categories.filter((c) => c.parent_id === pid);
  return (
    <NativeSelect id={id} value={value} onChange={(e) => onChange(e.target.value)} aria-invalid={!!error} aria-describedby={error ? `${id}-error` : undefined}>
      <option value="" disabled>Choose a category</option>
      {tops.map((t) =>
        children(t.id).length ? (
          <optgroup key={t.id} label={t.name}>
            <option value={t.id}>{t.name}</option>
            {children(t.id).map((c) => (
              <option key={c.id} value={c.id}>{c.name}</option>
            ))}
          </optgroup>
        ) : (
          <option key={t.id} value={t.id}>{t.name}</option>
        ),
      )}
    </NativeSelect>
  );
}

export { Input };
