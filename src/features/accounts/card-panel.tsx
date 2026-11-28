"use client";

import { CalendarClock, CircleAlert, CircleCheck, ChevronDown } from "lucide-react";
import { Meter } from "@/components/charts/bar-list";
import { Card } from "@/components/ui/card";
import type { CardStatement, CardSummary } from "@/domain/accounts";
import { daysBetween, formatDay, type IsoDate } from "@/domain/periods";
import type { EntrySummary } from "@/domain/reports";
import { cn } from "@/lib/utils";

type Fmt = (minor: number) => string;

/** Limit, available credit and utilisation. */
export function CardLimits({ summary, money }: { summary: CardSummary; money: Fmt }) {
  if (summary.utilization == null) {
    return <p className="text-sm text-muted-foreground">Add a credit limit to track available credit.</p>;
  }
  return (
    <div className="flex flex-col gap-3">
      <dl className="grid grid-cols-2 gap-4">
        <div>
          <dt className="text-xs text-muted-foreground">Available</dt>
          <dd data-testid="card-available" className="text-base font-semibold tabular-nums">{money(summary.available!)}</dd>
        </div>
        <div>
          <dt className="text-xs text-muted-foreground">Credit limit</dt>
          <dd className="text-base font-semibold tabular-nums">{money(summary.limit)}</dd>
        </div>
      </dl>
      <p className="text-xs text-muted-foreground">{Math.round(summary.utilization * 100)}% of limit used</p>
      {/* Utilisation over 30% is worth watching; over the limit is critical. */}
      <Meter ratio={summary.utilization} alertAt={0.3} labels={{ ok: "Healthy", near: "High use of your limit", over: "Over the limit" }} />
    </div>
  );
}

function statementStatus(s: CardStatement, today: IsoDate): { label: string; tone: "ok" | "due" | "late" | "open" } {
  if (s.open) return { label: `Closes ${formatDay(s.closesOn)}`, tone: "open" };
  if (s.closingBalance <= 0 || s.remaining === 0) return { label: s.closingBalance <= 0 ? "Nothing to pay" : "Paid", tone: "ok" };
  const d = daysBetween(today, s.dueOn);
  if (d < 0) return { label: `${-d} day${d === -1 ? "" : "s"} late`, tone: "late" };
  return { label: d === 0 ? "Due today" : `Due ${formatDay(s.dueOn)}`, tone: "due" };
}

/** The bill that matters now: the latest closed statement, or the running cycle if nothing is owed on it. */
export function CurrentCycle({ statements, today, money, onPay }: { statements: CardStatement[]; today: IsoDate; money: Fmt; onPay: (amount: number) => void }) {
  const [open, last] = statements;
  const lastOwing = last && !last.open && last.remaining > 0;
  return (
    <Card className="gap-4">
      <h2 className="text-base font-semibold">Billing cycle</h2>
      <dl className="grid grid-cols-2 gap-4 text-sm">
        <div>
          <dt className="text-xs text-muted-foreground">This cycle</dt>
          <dd className="font-medium">{formatDay(open.from)} to {formatDay(open.closesOn)}</dd>
        </div>
        <div>
          <dt className="text-xs text-muted-foreground">Spent this cycle</dt>
          <dd className="font-medium tabular-nums">{money(open.purchases + open.otherCharges)}</dd>
        </div>
      </dl>
      {lastOwing ? (
        <div className={cn("flex flex-wrap items-center gap-3 rounded-xl p-3", statementStatus(last, today).tone === "late" ? "bg-destructive/10" : "bg-secondary")}>
          {statementStatus(last, today).tone === "late" ? <CircleAlert className="size-5 text-destructive" /> : <CalendarClock className="size-5" />}
          <div className="min-w-0 flex-1">
            <p className="text-sm font-medium" data-testid="statement-remaining">{money(last.remaining)} to pay</p>
            <p className="text-xs text-muted-foreground">
              Statement of {formatDay(last.closesOn)} · {statementStatus(last, today).label}
            </p>
          </div>
          <button type="button" onClick={() => onPay(last.remaining)} className="h-9 rounded-lg bg-primary px-3 text-sm font-medium text-primary-foreground">
            Pay now
          </button>
        </div>
      ) : (
        <p className="flex items-center gap-2 text-sm text-muted-foreground">
          <CircleCheck className="size-4 text-success" /> Nothing due from the last statement. Next statement on {formatDay(open.closesOn)}, due {formatDay(open.dueOn)}.
        </p>
      )}
    </Card>
  );
}

/** Monthly statements, newest first, each opening to its transactions. */
export function Statements({
  statements,
  summaries,
  today,
  money,
}: {
  statements: CardStatement[];
  summaries: Map<string, EntrySummary>;
  today: IsoDate;
  money: Fmt;
}) {
  const closed = statements.filter((s) => !s.open && (s.entryIds.length > 0 || s.openingBalance !== 0));
  return (
    <Card className="gap-3">
      <h2 className="text-base font-semibold">Statements</h2>
      {closed.length === 0 ? (
        <p className="text-sm text-muted-foreground">Your first statement appears after the next billing date.</p>
      ) : (
        <ul className="flex flex-col divide-y">
          {closed.map((s) => {
            const status = statementStatus(s, today);
            return (
              <li key={s.closesOn}>
                <details className="group py-2">
                  <summary className="flex cursor-pointer list-none items-center gap-3">
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-medium">{formatDay(s.closesOn, "long")}</p>
                      <p className={cn("text-xs text-muted-foreground", status.tone === "late" && "font-medium text-destructive")}>{status.label}</p>
                    </div>
                    <span className="text-sm font-semibold tabular-nums">{money(s.closingBalance)}</span>
                    <ChevronDown className="size-4 text-muted-foreground transition-transform group-open:rotate-180" />
                  </summary>
                  <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-1 rounded-xl bg-secondary p-3 text-xs tabular-nums">
                    <dt className="text-muted-foreground">Previous balance</dt><dd className="text-right">{money(s.openingBalance)}</dd>
                    <dt className="text-muted-foreground">Purchases</dt><dd className="text-right">{money(s.purchases)}</dd>
                    {s.otherCharges !== 0 && (<><dt className="text-muted-foreground">Fees and corrections</dt><dd className="text-right">{money(s.otherCharges)}</dd></>)}
                    <dt className="text-muted-foreground">Payments</dt><dd className="text-right">−{money(s.payments)}</dd>
                    {s.credits !== 0 && (<><dt className="text-muted-foreground">Refunds</dt><dd className="text-right">−{money(s.credits)}</dd></>)}
                    <dt className="font-medium">Statement balance</dt><dd className="text-right font-medium">{money(s.closingBalance)}</dd>
                    <dt className="text-muted-foreground">Due date</dt><dd className="text-right">{formatDay(s.dueOn, "long")}</dd>
                    <dt className="text-muted-foreground">Paid since</dt><dd className="text-right">{money(s.paidAfterClose)}</dd>
                  </dl>
                  {s.entryIds.length > 0 && (
                    <ul className="mt-2 flex flex-col">
                      {s.entryIds.map((id) => {
                        const e = summaries.get(id);
                        if (!e) return null;
                        return (
                          <li key={id} className="flex items-center justify-between gap-3 py-1.5 text-sm">
                            <span className="min-w-0 truncate">
                              <span className="mr-2 text-xs text-muted-foreground">{formatDay(e.date)}</span>
                              {e.title}
                            </span>
                            <span className="shrink-0 tabular-nums">{e.direction === "in" || e.type === "card_payment" ? "−" : ""}{money(e.amount)}</span>
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </details>
              </li>
            );
          })}
        </ul>
      )}
    </Card>
  );
}
