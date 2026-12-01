"use client";

import { useEffect, useRef } from "react";
import { toast } from "sonner";
import { useLedger } from "@/features/ledger/use-ledger";
import { useMoney } from "@/features/profile/use-money";
import { useSync, useSyncStatus } from "@/features/sync/sync-provider";
import { planAutoRuns } from "./prepare-recurring";

/**
 * Records what "Record it for me" rules owe, whenever the app is open: on start,
 * after each sync, and at the first render after midnight. It waits for the first
 * sync of the session (or for the device to be offline) so a phone that has been
 * away catches up on what other devices recorded first. Even when two devices run
 * at once, each occurrence is one row (deterministic ids, one entry per rule and date).
 */
export function useRecurringRunner() {
  const ledger = useLedger();
  const { write } = useSync();
  const { today } = useMoney();
  const synced = useSyncStatus((s) => s.lastSyncedAt != null || s.state === "offline");
  const running = useRef(false);
  const warned = useRef(new Set<string>());

  useEffect(() => {
    if (!ledger || !synced || running.current) return;
    const plan = planAutoRuns(ledger.rules ?? [], ledger, today);
    for (const p of plan.problems) {
      if (warned.current.has(p.ruleId)) continue;
      warned.current.add(p.ruleId);
      toast.error(`${p.name} could not be recorded: ${p.message} Edit it under Budgets, Recurring.`);
    }
    if (plan.writes.length === 0) return;
    running.current = true;
    void (async () => {
      try {
        for (const w of plan.writes) await write(w);
        if (plan.recorded > 0) toast.success(plan.recorded === 1 ? "1 recurring transaction recorded" : `${plan.recorded} recurring transactions recorded`);
      } catch (e) {
        toast.error(`Recurring transactions could not be recorded${e instanceof Error ? `: ${e.message}` : ""}`);
      } finally {
        running.current = false;
      }
    })();
  }, [ledger, synced, today, write]);
}

/** Mount once inside the signed-in app. */
export function RecurringRunner() {
  useRecurringRunner();
  return null;
}
