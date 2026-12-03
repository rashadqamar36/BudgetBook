"use client";

import { CalendarClock, CircleAlert, CreditCard, Plus } from "lucide-react";
import Link from "next/link";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { addDaysIso, daysBetween, formatDay, type IsoDate } from "@/domain/periods";
import type { EntrySummary, UpcomingBill } from "@/domain/reports";
import { accountClassOf, type Account, type CreditCardDetails } from "@/domain/types";
import { AccountRow } from "@/features/accounts/account-row";
import { useQuickAdd } from "@/features/quick-add/store";
import { dayHeading, EntryItem, groupByDay } from "@/features/transactions/entry-item";
import { cn } from "@/lib/utils";

type Fmt = (minor: number) => string;


function SectionCard({ title, action, children }: { title: string; action?: React.ReactNode; children: React.ReactNode }) {
  return (
    <Card className="gap-3">
      <div className="flex items-center justify-between gap-3">
        <h3 className="text-[17px] font-semibold tracking-tight">{title}</h3>
        {action}
      </div>
      {children}
    </Card>
  );
}

export function AccountsOverview({
  accounts,
  balances,
  cards,
  currency,
  money,
}: {
  accounts: Account[];
  balances: Map<string, number>;
  cards: Map<string, CreditCardDetails>;
  currency: string;
  money: Fmt;
}) {
  const openAccount = useQuickAdd((s) => s.openAccount);
  const rank = (a: Account) => (accountClassOf(a.kind) === "asset" ? 0 : 1);
  const sorted = [...accounts].sort((a, b) => rank(a) - rank(b) || a.sort_order - b.sort_order || a.name.localeCompare(b.name));
  return (
    <SectionCard
      title="Accounts"
      action={
        <Button variant="ghost" size="sm" onClick={() => openAccount()}>
          <Plus /> Add
        </Button>
      }
    >
      <ul className="flex flex-col">
        {sorted.map((a) => (
          <AccountRow key={a.id} account={a} signedBalance={balances.get(a.id) ?? 0} card={cards.get(a.id)} baseCurrency={currency} money={money} />
        ))}
      </ul>
    </SectionCard>
  );
}

function dueText(bill: UpcomingBill, today: IsoDate) {
  const d = daysBetween(today, bill.dueOn);
  if (d < 0) return `${-d} day${d === -1 ? "" : "s"} late`;
  if (d === 0) return "Due today";
  if (d === 1) return "Due tomorrow";
  return `Due ${formatDay(bill.dueOn)} · in ${d} days`;
}

export function UpcomingBills({ bills, today, money }: { bills: UpcomingBill[]; today: IsoDate; money: Fmt }) {
  const shown = bills.slice(0, 6);
  return (
    <SectionCard title="Upcoming bills">
      {shown.length === 0 ? (
        <p className="py-4 text-sm text-muted-foreground">
          Nothing due before {formatDay(addDaysIso(today, 30))}. Card statements and repeating payments show here.
        </p>
      ) : (
        <ul className="-mx-2 flex flex-col">
          {shown.map((b) => (
            <li key={b.key} className="flex items-center gap-3 rounded-2xl px-2 py-2.5">
              <span className={cn("grid size-11 shrink-0 place-items-center rounded-full bg-accent text-accent-foreground", b.overdue && "bg-destructive/12 text-destructive")}>
                {b.overdue ? <CircleAlert className="size-4" /> : b.kind === "card" ? <CreditCard className="size-4" /> : <CalendarClock className="size-4" />}
              </span>
              <div className="min-w-0 flex-1">
                <p className="truncate text-[15px] font-semibold">{b.title}</p>
                <p className={cn("text-xs text-muted-foreground", b.overdue && "font-medium text-destructive")}>{dueText(b, today)}</p>
              </div>
              <span className="shrink-0 text-sm font-semibold tabular-nums">{money(b.amount)}</span>
            </li>
          ))}
        </ul>
      )}
    </SectionCard>
  );
}

/** Latest transactions as a timeline, grouped by day. */
export function RecentActivity({ items, today, money, title = "Recent activity", showAll = true }: { items: EntrySummary[]; today: IsoDate; money: Fmt; title?: string; showAll?: boolean }) {
  const openEntry = useQuickAdd((s) => s.openEntry);
  const groups = groupByDay(items);
  return (
    <SectionCard
      title={title}
      action={
        showAll && items.length > 0 && (
          <Link href="/transactions/" className="rounded-full bg-accent px-3 py-1 text-xs font-semibold text-accent-foreground">
            See all
          </Link>
        )
      }
    >
      {groups.length === 0 ? (
        <div className="flex flex-col items-start gap-3 py-2">
          <p className="text-sm text-muted-foreground">No transactions yet.</p>
          <Button size="sm" onClick={() => openEntry("expense")}>
            <Plus /> Add a transaction
          </Button>
        </div>
      ) : (
        <ol className="flex flex-col gap-4" data-testid="recent-activity">
          {groups.map((g) => (
            <li key={g.date}>
              <p className="mb-1 text-xs font-semibold tracking-wide text-muted-foreground uppercase">{dayHeading(g.date, today)}</p>
              <ul className="-mx-2 flex flex-col">
                {g.items.map((e) => (
                  <EntryItem key={e.id} entry={e} money={money} />
                ))}
              </ul>
            </li>
          ))}
        </ol>
      )}
    </SectionCard>
  );
}
