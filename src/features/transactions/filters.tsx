"use client";

import { Search, SlidersHorizontal, X } from "lucide-react";
import { useState } from "react";
import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import { maskedNumber } from "@/domain/accounts";
import { isIsoDate, monthEnd, monthKey, monthStart, shiftMonth, type IsoDate } from "@/domain/periods";
import { TYPE_GROUPS, type TransactionFilter, type TypeGroup } from "@/domain/transactions";
import type { Account, Category } from "@/domain/types";
import { cn } from "@/lib/utils";

export type DateRange = "all" | "this_month" | "last_month" | "this_year" | "custom";

const RANGES: { key: DateRange; label: string }[] = [
  { key: "all", label: "All time" },
  { key: "this_month", label: "This month" },
  { key: "last_month", label: "Last month" },
  { key: "this_year", label: "This year" },
  { key: "custom", label: "Custom" },
];

interface FilterState {
  query: string;
  range: DateRange;
  from: IsoDate;
  to: IsoDate;
  group: TypeGroup | "";
  accountId: string;
  categoryId: string;
  set: (patch: Partial<Omit<FilterState, "set" | "clear">>) => void;
  clear: () => void;
}

const EMPTY = { query: "", range: "all" as DateRange, from: "", to: "", group: "" as const, accountId: "", categoryId: "" };

/** Transaction filters, remembered for this browser tab. */
export const useTransactionFilters = create<FilterState>()(
  persist((set) => ({ ...EMPTY, set: (patch) => set(patch), clear: () => set(EMPTY) }), {
    name: "budgetbook-transaction-filters",
    storage: createJSONStorage(() => sessionStorage),
  }),
);

/** The filter as the domain function takes it, with dates worked out from today. */
export function resolveFilter(s: Pick<FilterState, keyof typeof EMPTY>, today: IsoDate): TransactionFilter {
  const month = monthKey(today);
  let from: IsoDate | null = null;
  let to: IsoDate | null = null;
  if (s.range === "this_month") [from, to] = [monthStart(month), monthEnd(month)];
  else if (s.range === "last_month") [from, to] = [monthStart(shiftMonth(month, -1)), monthEnd(shiftMonth(month, -1))];
  else if (s.range === "this_year") [from, to] = [`${today.slice(0, 4)}-01-01`, `${today.slice(0, 4)}-12-31`];
  else if (s.range === "custom") [from, to] = [isIsoDate(s.from) ? s.from : null, isIsoDate(s.to) ? s.to : null];
  return { query: s.query, from, to, group: s.group || null, accountId: s.accountId || null, categoryId: s.categoryId || null };
}

export function activeFilterCount(s: Pick<FilterState, keyof typeof EMPTY>): number {
  return [s.range !== "all", !!s.group, !!s.accountId, !!s.categoryId].filter(Boolean).length;
}

export function TransactionFilters({ accounts, categories }: { accounts: Account[]; categories: Category[] }) {
  const f = useTransactionFilters();
  const count = activeFilterCount(f);
  const [open, setOpen] = useState(count > 0);
  const mains = categories.filter((c) => !c.parent_id);
  const kids = (id: string) => categories.filter((c) => c.parent_id === id);
  const catGroups = (["expense", "income"] as const).map((kind) => ({ kind, tops: mains.filter((c) => c.kind === kind) }));

  return (
    <div className="flex flex-col gap-3">
      <div className="flex gap-2">
        <div className="relative min-w-0 flex-1">
          <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            type="search"
            aria-label="Search transactions"
            placeholder="Search transactions"
            value={f.query}
            onChange={(e) => f.set({ query: e.target.value })}
            className="search-field h-10 pl-9"
            enterKeyHint="search"
          />
        </div>
        <Button variant="outline" className="relative h-10 shrink-0 border-transparent px-3.5 shadow-[var(--shadow-card)]" aria-expanded={open} aria-controls="tx-filters" onClick={() => setOpen(!open)}>
          <SlidersHorizontal /> <span className="max-sm:sr-only">Filters</span>
          {count > 0 && <span className="grid size-5 place-items-center rounded-full bg-primary text-[11px] font-semibold text-primary-foreground">{count}</span>}
        </Button>
      </div>

      {open && (
        <div id="tx-filters" className="flex flex-col gap-3 rounded-3xl bg-card p-4 shadow-[var(--shadow-card)] dark:border">
          <div role="radiogroup" aria-label="Dates" className="-mx-4 flex gap-2 overflow-x-auto px-4 pb-1 [scrollbar-width:none]">
            {RANGES.map((r) => (
              <button key={r.key} type="button" role="radio" aria-checked={f.range === r.key} onClick={() => f.set({ range: r.key })}
                className={cn("h-8 shrink-0 rounded-full bg-secondary px-3.5 text-sm font-medium text-secondary-foreground", f.range === r.key && "bg-primary text-primary-foreground shadow-sm shadow-primary/25")}>
                {r.label}
              </button>
            ))}
          </div>
          {f.range === "custom" && (
            <div className="grid grid-cols-2 gap-3">
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="tx-from">From</Label>
                <Input id="tx-from" type="date" value={f.from} max={f.to || undefined} onChange={(e) => f.set({ from: e.target.value })} />
              </div>
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="tx-to">To</Label>
                <Input id="tx-to" type="date" value={f.to} min={f.from || undefined} onChange={(e) => f.set({ to: e.target.value })} />
              </div>
            </div>
          )}
          <div className="grid gap-3 sm:grid-cols-3">
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="tx-type">Type</Label>
              <NativeSelect id="tx-type" value={f.group} onChange={(e) => f.set({ group: e.target.value as TypeGroup | "" })}>
                <option value="">All types</option>
                {Object.entries(TYPE_GROUPS).map(([k, g]) => (
                  <option key={k} value={k}>{g.label}</option>
                ))}
              </NativeSelect>
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="tx-account">Account</Label>
              <NativeSelect id="tx-account" value={f.accountId} onChange={(e) => f.set({ accountId: e.target.value })}>
                <option value="">All accounts</option>
                {accounts.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name}{a.number_last4 ? ` ${maskedNumber(a.number_last4)}` : ""}{a.archived_at ? " (archived)" : ""}
                  </option>
                ))}
              </NativeSelect>
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="tx-category">Category</Label>
              <NativeSelect id="tx-category" value={f.categoryId} onChange={(e) => f.set({ categoryId: e.target.value })}>
                <option value="">All categories</option>
                {catGroups.map(({ kind, tops }) => (
                  <optgroup key={kind} label={kind === "income" ? "Income" : "Spending"}>
                    {tops.flatMap((t) => [
                      <option key={t.id} value={t.id}>{t.name}{t.archived_at ? " (archived)" : ""}</option>,
                      ...kids(t.id).map((c) => (
                        <option key={c.id} value={c.id}>{"  "}{c.name}</option>
                      )),
                    ])}
                  </optgroup>
                ))}
              </NativeSelect>
            </div>
          </div>
          {count > 0 && (
            <Button variant="ghost" size="sm" className="self-start" onClick={() => f.set({ range: "all", group: "", accountId: "", categoryId: "" })}>
              <X /> Clear filters
            </Button>
          )}
        </div>
      )}
    </div>
  );
}
