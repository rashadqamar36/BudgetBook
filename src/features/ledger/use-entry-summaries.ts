"use client";

import { useMemo } from "react";
import { recentEntries, summarizeEntry, type EntrySummary } from "@/domain/reports";
import type { Posting } from "@/domain/types";
import type { LiveLedger } from "./use-ledger";

/** The latest live entries, described the way a person reads them. */
export function useEntrySummaries(ledger: LiveLedger | undefined, limit: number): EntrySummary[] | undefined {
  return useMemo(() => {
    if (!ledger) return undefined;
    const byEntry = new Map<string, Posting[]>();
    for (const p of ledger.postings) {
      const list = byEntry.get(p.entry_id);
      if (list) list.push(p);
      else byEntry.set(p.entry_id, [p]);
    }
    return recentEntries(ledger.entries, limit).map((e) => summarizeEntry(e, byEntry.get(e.id) ?? [], ledger.accountsById, ledger.categoriesById));
  }, [ledger, limit]);
}
