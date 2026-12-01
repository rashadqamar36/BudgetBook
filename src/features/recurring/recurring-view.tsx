"use client";

import { CalendarClock, CircleAlert, Plus, Repeat } from "lucide-react";
import { useMemo, useState } from "react";
import { toast } from "sonner";
import { EmptyState } from "@/components/shared/empty-state";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { addDaysIso, daysBetween, formatDay, type IsoDate } from "@/domain/periods";
import { describeSchedule, isRuleActive } from "@/domain/recurring";
import { ENTRY_LABELS, templateAmount } from "@/domain/reports";
import { isFormEntryType } from "@/domain/transactions";
import type { RecurringRule } from "@/domain/types";
import type { LiveLedger } from "@/features/ledger/use-ledger";
import { useMoney } from "@/features/profile/use-money";
import { useQuickAdd } from "@/features/quick-add/store";
import { useSync } from "@/features/sync/sync-provider";
import { cn } from "@/lib/utils";
import { planAutoRuns, prepareSkip, ruleDue } from "./prepare-recurring";

/** How far ahead "remind me" rules show as due here. */
const DUE_WINDOW_DAYS = 7;

function dueText(date: IsoDate, today: IsoDate): string {
  const d = daysBetween(today, date);
  if (d < 0) return `${-d} day${d === -1 ? "" : "s"} late`;
  if (d === 0) return "Due today";
  if (d === 1) return "Due tomorrow";
  return `Due ${formatDay(date)}`;
}

/** Recurring income and bills: what is due now (record or skip), and every rule with its schedule. */
export function RecurringView({ ledger }: { ledger: LiveLedger }) {
  const { today, money } = useMoney();
  const { write } = useSync();
  const { openRule, recordOccurrence } = useQuickAdd();
  const [busy, setBusy] = useState<string | null>(null);

  const rules = useMemo(
    () => (ledger.rules ?? []).filter((r) => !r.deleted_at).sort((a, b) => (a.description ?? "").localeCompare(b.description ?? "")),
    [ledger.rules],
  );
  const status = useMemo(() => new Map(rules.map((r) => [r.id, ruleDue(r, ledger.entries, today)])), [rules, ledger.entries, today]);
  const problems = useMemo(() => new Map(planAutoRuns(rules, ledger, today).problems.map((p) => [p.ruleId, p.message])), [rules, ledger, today]);
  const due = rules
    .filter((r) => isRuleActive(r) && r.mode === "remind")
    .map((r) => ({ rule: r, ...status.get(r.id)! }))
    .filter((x) => x.next && x.next <= addDaysIso(today, DUE_WINDOW_DAYS))
    .sort((a, b) => a.next!.localeCompare(b.next!));

  const skip = async (rule: RecurringRule, date: IsoDate) => {
    setBusy(rule.id);
    try {
      for (const w of prepareSkip(rule, date, ledger.entries)) await write(w);
      toast.success(`${rule.description} for ${formatDay(date)} skipped`);
    } catch (e) {
      toast.error(e instanceof Error ? `Could not skip: ${e.message}` : "Could not skip.");
    } finally {
      setBusy(null);
    }
  };

  if (rules.length === 0) {
    return (
      <EmptyState icon={Repeat} title="No recurring transactions yet">
        <p>Add your salary, rent, electricity, internet, loan instalments and subscriptions once. The app records them for you, or reminds you when they are due.</p>
        <Button className="mt-4" onClick={() => openRule()}><Plus /> Add recurring</Button>
      </EmptyState>
    );
  }

  return (
    <div className="flex flex-col gap-4">
      {due.length > 0 && (
        <Card className="gap-1">
          <h3 className="pb-1 text-sm font-semibold">Due now</h3>
          <ul className="-mx-2 flex flex-col" data-testid="due-list">
            {due.map(({ rule, next, lateCount }) => {
              const late = next! < today;
              return (
                <li key={rule.id} className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-xl px-2 py-2.5">
                  <span className={cn("grid size-9 shrink-0 place-items-center rounded-xl bg-secondary", late && "bg-destructive/10 text-destructive")}>
                    {late ? <CircleAlert className="size-4" /> : <CalendarClock className="size-4" />}
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium">{rule.description}</p>
                    <p className={cn("text-xs text-muted-foreground", late && "font-medium text-destructive")}>
                      {dueText(next!, today)}{lateCount ? ` · ${lateCount} more after this` : ""}
                    </p>
                  </div>
                  <span className="shrink-0 text-sm font-semibold tabular-nums">{money(templateAmount(rule))}</span>
                  <div className="flex w-full justify-end gap-2 sm:w-auto">
                    <Button size="sm" variant="ghost" disabled={busy === rule.id} onClick={() => void skip(rule, next!)}>Skip</Button>
                    <Button size="sm" disabled={busy === rule.id || !isFormEntryType(rule.template.type)}
                      onClick={() => isFormEntryType(rule.template.type) && recordOccurrence({ ruleId: rule.id, date: next! }, rule.template.type)}>
                      Record
                    </Button>
                  </div>
                </li>
              );
            })}
          </ul>
        </Card>
      )}

      <Card className="gap-1">
        <div className="flex items-center justify-between gap-2 pb-1">
          <h3 className="text-sm font-semibold">All recurring</h3>
          <Button size="sm" variant="outline" onClick={() => openRule()}><Plus /> Add</Button>
        </div>
        <ul className="-mx-2 flex flex-col divide-y" data-testid="rule-list">
          {rules.map((rule) => {
            const s = status.get(rule.id)!;
            const problem = problems.get(rule.id);
            return (
              <li key={rule.id}>
                <button type="button" onClick={() => openRule(rule.id)} data-testid="rule-row"
                  className="flex w-full items-center gap-3 rounded-xl px-2 py-3 text-left hover:bg-accent/50">
                  <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-secondary"><Repeat className="size-4" /></span>
                  <div className="min-w-0 flex-1">
                    <p className="flex items-center gap-2 truncate text-sm font-medium">
                      {rule.description}
                      {rule.paused_at ? <Badge>Paused</Badge> : problem ? <Badge variant="destructive">Needs attention</Badge> : null}
                    </p>
                    <p className="text-xs text-muted-foreground">
                      {ENTRY_LABELS[rule.template.type]} · {describeSchedule(rule)}
                    </p>
                    <p className="truncate text-xs text-muted-foreground">
                      {rule.paused_at
                        ? "Not recording while paused"
                        : problem
                          ? problem
                          : s.next
                            ? `${rule.mode === "auto" ? "Records" : "Reminds"} ${formatDay(s.next, "long")}`
                            : "Ended"}
                    </p>
                  </div>
                  <span className="shrink-0 text-sm font-semibold tabular-nums">{money(templateAmount(rule))}</span>
                </button>
              </li>
            );
          })}
        </ul>
      </Card>
      <p className="text-center text-xs text-muted-foreground">Each date is recorded once, even if two of your devices are offline when it falls due.</p>
    </div>
  );
}
