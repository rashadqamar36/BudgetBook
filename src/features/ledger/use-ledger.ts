"use client";

import { useLiveQuery } from "dexie-react-hooks";
import { useMemo } from "react";
import type { LocalMeta } from "@/data/local/db";
import { livePostings, type Ledger } from "@/domain/reports";
import type { Account, Attachment, Budget, Category, CreditCardDetails, JournalEntry, RecurringRule } from "@/domain/types";
import { useSync } from "@/features/sync/sync-provider";

export interface LiveLedger extends Ledger {
  entries: (JournalEntry & LocalMeta)[];
  live: ReturnType<typeof livePostings>;
  accountsById: Map<string, Account>;
  categoriesById: Map<string, Category>;
  equityAccountId: string | null;
  attachments: (Attachment & LocalMeta)[];
}

/**
 * The whole ledger, read live from the device database. Every figure on screen is
 * calculated from this; screens re-render as soon as a local write or a sync lands.
 * Returns undefined while the first read is in flight.
 */
export function useLedger(): LiveLedger | undefined {
  const { db } = useSync();
  const raw = useLiveQuery(async () => {
    if (!db) return null;
    return db.transaction("r", [db.accounts, db.categories, db.journal_entries, db.postings, db.budgets, db.credit_card_details, db.recurring_rules, db.attachments], async () => {
      const [accounts, categories, entries, postings, budgets, cards, rules, attachments] = await Promise.all([
        db.accounts.toArray(),
        db.categories.toArray(),
        db.journal_entries.toArray(),
        db.postings.toArray(),
        db.budgets.toArray(),
        db.credit_card_details.toArray(),
        db.recurring_rules.toArray(),
        db.attachments.toArray(),
      ]);
      return {
        accounts,
        // Deleted categories stay in: old entries that used them must still add up.
        categories,
        entries,
        postings,
        budgets: budgets as unknown as Budget[],
        cards: cards as unknown as CreditCardDetails[],
        rules: rules as unknown as RecurringRule[],
        attachments: (attachments as unknown as (Attachment & LocalMeta)[]).filter((a) => !a.deleted_at),
      };
    });
  }, [db]);

  return useMemo(() => {
    if (!raw) return undefined;
    const accountsById = new Map(raw.accounts.map((a) => [a.id, a]));
    return {
      ...raw,
      live: livePostings(raw),
      accountsById,
      categoriesById: new Map(raw.categories.map((c) => [c.id, c])),
      equityAccountId: raw.accounts.find((a) => a.is_system && a.kind === "equity" && !a.deleted_at)?.id ?? null,
    };
  }, [raw]);
}
