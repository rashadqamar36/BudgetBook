"use client";

import { useLiveQuery } from "dexie-react-hooks";
import { GitMerge, Loader2 } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import type { BudgetBookDB, LocalConflict } from "@/data/local/db";
import type { ConflictResolution } from "@/data/sync/types";
import { OfflineError } from "@/data/sync/types";
import { formatDay } from "@/domain/periods";
import { summarizeEntry, type EntrySummary } from "@/domain/reports";
import type { JournalEntry, Posting } from "@/domain/types";
import { useMoney } from "@/features/profile/use-money";
import { cn } from "@/lib/utils";
import { deviceId, useSync } from "./sync-provider";

const ENTITY_LABEL: Record<string, string> = {
  profiles: "Your profile",
  accounts: "An account",
  credit_card_details: "Card details",
  loan_details: "Loan details",
  categories: "A category",
  recurring_rules: "A recurring transaction",
  import_batches: "An import",
  journal_entries: "A transaction",
  attachments: "A receipt",
  budgets: "A budget",
  card_statements: "A card statement",
};

interface Version {
  deleted: boolean;
  summary: EntrySummary | null;
}

/** Both versions of a conflicted transaction, as the person would recognise them. */
async function versions(db: BudgetBookDB, c: LocalConflict): Promise<{ showing: Version; other: Version } | null> {
  if (c.entity !== "journal_entries") return null;
  const row = await db.journal_entries.get(c.entity_id);
  if (!row) return null;
  const [postings, accounts, categories] = await Promise.all([
    db.postings.where("entry_id").equals(c.entity_id).toArray(),
    db.accounts.toArray(),
    db.categories.toArray(),
  ]);
  const accountMap = new Map(accounts.map((a) => [a.id, a]));
  const categoryMap = new Map(categories.map((x) => [x.id, x]));
  const summary = (entry: JournalEntry, lines: Posting[]) => summarizeEntry({ ...entry, _pending: 0 }, lines, accountMap, categoryMap);

  const { op, base_version: _b, postings: clientPostings, ...fields } = c.client_data as Record<string, unknown> & { op?: string; postings?: Posting[] };
  void _b;
  const otherEntry = { ...row, ...fields } as JournalEntry;
  const otherLines = Array.isArray(clientPostings) ? clientPostings.map((p) => ({ ...p, entry_id: row.id })) : postings;
  return {
    showing: { deleted: !!row.deleted_at, summary: summary(row, postings) },
    other: { deleted: op === "delete", summary: op === "delete" ? null : summary(otherEntry, otherLines) },
  };
}

function VersionBox({ label, version, money, differs }: { label: string; version: Version | undefined; money: (n: number) => string; differs: (k: keyof EntrySummary) => boolean }) {
  const s = version?.summary;
  return (
    <div className="flex min-w-0 flex-1 flex-col gap-1 rounded-xl border bg-secondary/40 p-3">
      <p className="text-xs font-medium text-muted-foreground">{label}</p>
      {version?.deleted ? (
        <p className="text-sm font-semibold text-destructive">Deleted</p>
      ) : s ? (
        <>
          <p className={cn("text-base font-semibold tabular-nums", differs("amount") && "text-primary")} data-testid="conflict-amount">{money(s.amount)}</p>
          <p className={cn("truncate text-sm", differs("title") && "text-primary")}>{s.title}</p>
          <p className={cn("truncate text-xs text-muted-foreground", differs("date") && "font-medium text-primary")}>{formatDay(s.date, "long")}</p>
          {s.detail && <p className={cn("truncate text-xs text-muted-foreground", differs("detail") && "font-medium text-primary")}>{s.detail}</p>}
        </>
      ) : (
        <p className="text-sm text-muted-foreground">Not on this device yet</p>
      )}
    </div>
  );
}

/**
 * One conflict: the version showing and the other change side by side, and the
 * person's three choices. Nothing is applied until they choose.
 */
export function ConflictCard({ conflict }: { conflict: LocalConflict }) {
  const { db, engine } = useSync();
  const { money } = useMoney();
  const [busy, setBusy] = useState<ConflictResolution | null>(null);
  const both = useLiveQuery(async () => (db ? versions(db, conflict) : null), [db, conflict]);
  const isDelete = conflict.client_data.op === "delete";
  const mine = !conflict.device_id || conflict.device_id === deviceId();
  const otherLabel = `${isDelete ? "Deleted" : "Changed"} on ${mine ? "this device" : "another device"}`;
  const differs = (k: keyof EntrySummary) => !!both?.showing.summary && !!both.other.summary && both.showing.summary[k] !== both.other.summary[k];
  const canKeepBoth = conflict.entity === "journal_entries" && !isDelete && !both?.showing.deleted;

  async function choose(resolution: ConflictResolution) {
    if (!engine) return;
    setBusy(resolution);
    try {
      await engine.resolveConflict(conflict.id, resolution);
      toast.success(resolution === "kept_both" ? "Both versions kept" : "Sorted");
    } catch (e) {
      toast.error(e instanceof OfflineError ? "Connect to the internet to choose." : e instanceof Error ? `Could not apply: ${e.message}` : "Could not apply.");
    } finally {
      setBusy(null);
    }
  }

  return (
    <li className="flex flex-col gap-3 px-3.5 py-3" data-testid="conflict">
      <p className="flex items-start gap-2 text-sm">
        <GitMerge className="mt-0.5 size-4 shrink-0 text-warning" />
        <span>
          {ENTITY_LABEL[conflict.entity] ?? "A change"} was {isDelete ? "deleted on one device and changed on another" : "changed on two devices"}.
          {" "}The version showing stays until you choose.
        </span>
      </p>
      {conflict.entity === "journal_entries" && (
        <div className="flex flex-col gap-2 sm:flex-row">
          <VersionBox label="Showing now" version={both?.showing} money={money} differs={differs} />
          <VersionBox label={otherLabel} version={both?.other} money={money} differs={differs} />
        </div>
      )}
      <div className="flex flex-wrap gap-2">
        <Button size="sm" variant="outline" disabled={busy != null} onClick={() => void choose("kept_server")}>
          {busy === "kept_server" && <Loader2 className="animate-spin" />} Keep showing version
        </Button>
        <Button size="sm" variant="outline" disabled={busy != null} onClick={() => void choose("kept_client")}>
          {busy === "kept_client" && <Loader2 className="animate-spin" />} {isDelete ? "Delete it" : both?.showing.deleted ? "Restore with this change" : "Use the other version"}
        </Button>
        {canKeepBoth && (
          <Button size="sm" variant="outline" disabled={busy != null} onClick={() => void choose("kept_both")}>
            {busy === "kept_both" && <Loader2 className="animate-spin" />} Keep both
          </Button>
        )}
      </div>
    </li>
  );
}
