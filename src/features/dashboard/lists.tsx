"use client";

import { ArrowDownLeft, ArrowLeftRight, ArrowUpRight, Banknote, CalendarClock, CircleAlert, CloudUpload, CreditCard, HandCoins, Landmark, PiggyBank, Plus, Wallet, type LucideIcon } from "lucide-react";
import Link from "next/link";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { addDaysIso, daysBetween, formatDay, type IsoDate } from "@/domain/periods";
import { displayBalance, type EntrySummary, type UpcomingBill } from "@/domain/reports";
import { accountClassOf, type Account, type AccountKind, type CreditCardDetails } from "@/domain/types";
import { useQuickAdd } from "@/features/quick-add/store";
import { cn } from "@/lib/utils";

type Fmt = (minor: number) => string;

export const ACCOUNT_ICONS: Record<AccountKind, LucideIcon> = {
  bank: Landmark,
  savings: PiggyBank,
  current: Landmark,
  cash: Banknote,
  credit_card: CreditCard,
  loan_payable: HandCoins,
  loan_receivable: HandCoins,
  other_asset: Wallet,
  other_liability: Wallet,
  equity: Wallet,
};

function SectionCard({ title, action, children }: { title: string; action?: React.ReactNode; children: React.ReactNode }) {
  return (
    <Card className="gap-3">
      <div className="flex items-center justify-between gap-3">
        <h3 className="text-base font-semibold">{title}</h3>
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
        <Button variant="ghost" size="sm" onClick={openAccount}>
          <Plus /> Add
        </Button>
      }
    >
      <ul className="-mx-2 flex flex-col">
        {sorted.map((a) => {
          const Icon = ACCOUNT_ICONS[a.kind];
          const shown = displayBalance(a, balances.get(a.id) ?? 0);
          const card = cards.get(a.id);
          const available = card && card.credit_limit > 0 ? card.credit_limit - shown : null;
          return (
            <li key={a.id} className="flex items-center gap-3 rounded-xl px-2 py-2.5">
              <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-secondary text-secondary-foreground">
                <Icon className="size-4" />
              </span>
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-medium">
                  {a.name}
                  {a.number_last4 && <span className="ml-1.5 text-muted-foreground">•• {a.number_last4}</span>}
                </p>
                <p className="truncate text-xs text-muted-foreground">
                  {accountClassOf(a.kind) === "liability" ? "Owed" : "Balance"}
                  {available != null && ` · ${money(available)} available`}
                  {a.archived_at && " · Archived"}
                  {a.currency !== currency && ` · ${a.currency}, not in totals`}
                </p>
              </div>
              <span className={cn("shrink-0 text-sm font-semibold tabular-nums", shown < 0 && "text-destructive")}>{money(shown)}</span>
            </li>
          );
        })}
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
            <li key={b.key} className="flex items-center gap-3 rounded-xl px-2 py-2.5">
              <span className={cn("grid size-9 shrink-0 place-items-center rounded-xl bg-secondary", b.overdue && "bg-destructive/10 text-destructive")}>
                {b.overdue ? <CircleAlert className="size-4" /> : b.kind === "card" ? <CreditCard className="size-4" /> : <CalendarClock className="size-4" />}
              </span>
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-medium">{b.title}</p>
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

const DIRECTION_ICON = { in: ArrowDownLeft, out: ArrowUpRight, move: ArrowLeftRight } as const;

function dayHeading(date: IsoDate, today: IsoDate) {
  const d = daysBetween(date, today);
  if (d === 0) return "Today";
  if (d === 1) return "Yesterday";
  if (d === -1) return "Tomorrow";
  return formatDay(date, "long");
}

/** Latest transactions as a timeline, grouped by day. */
export function RecentActivity({ items, today, money, title = "Recent activity", showAll = true }: { items: EntrySummary[]; today: IsoDate; money: Fmt; title?: string; showAll?: boolean }) {
  const openEntry = useQuickAdd((s) => s.openEntry);
  const groups: { date: IsoDate; items: EntrySummary[] }[] = [];
  for (const item of items) {
    const g = groups[groups.length - 1];
    if (g && g.date === item.date) g.items.push(item);
    else groups.push({ date: item.date, items: [item] });
  }
  return (
    <SectionCard
      title={title}
      action={
        showAll && items.length > 0 && (
          <Link href="/transactions/" className="text-sm font-medium text-primary">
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
              <p className="mb-1 text-xs font-medium text-muted-foreground">{dayHeading(g.date, today)}</p>
              <ul className="-mx-2 flex flex-col">
                {g.items.map((e) => {
                  const Icon = DIRECTION_ICON[e.direction];
                  return (
                    <li key={e.id} className="flex items-center gap-3 rounded-xl px-2 py-2">
                      <span
                        className={cn(
                          "grid size-9 shrink-0 place-items-center rounded-xl bg-secondary text-secondary-foreground",
                          e.direction === "in" && "bg-success/12 text-success",
                        )}
                      >
                        <Icon className="size-4" />
                      </span>
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm font-medium">{e.title}</p>
                        <p className="truncate text-xs text-muted-foreground">{e.detail}</p>
                      </div>
                      <div className="shrink-0 text-right">
                        <p className={cn("text-sm font-semibold tabular-nums", e.direction === "in" && "text-success")}>
                          {e.direction === "in" ? "+" : e.direction === "out" ? "−" : ""}
                          {money(e.amount)}
                        </p>
                        {e.pending && (
                          <p className="flex items-center justify-end gap-1 text-[11px] text-muted-foreground">
                            <CloudUpload className="size-3" /> Not synced
                          </p>
                        )}
                      </div>
                    </li>
                  );
                })}
              </ul>
            </li>
          ))}
        </ol>
      )}
    </SectionCard>
  );
}
