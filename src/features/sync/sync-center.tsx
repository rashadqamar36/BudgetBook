"use client";

import { formatDistanceToNow } from "date-fns";
import { useLiveQuery } from "dexie-react-hooks";
import { AlertTriangle, GitMerge, HardDrive, KeyRound, RefreshCw } from "lucide-react";
import { useEffect, useState } from "react";
import { SyncBadge } from "@/components/shared/sync-badge";
import { Button } from "@/components/ui/button";
import { Card, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { supabase } from "@/data/remote/supabase";
import { ConflictCard } from "./conflict-card";
import { useSync, useSyncStatus } from "./sync-provider";

const ENTITY_LABEL: Record<string, string> = {
  profiles: "Profile",
  accounts: "Account",
  credit_card_details: "Card details",
  loan_details: "Loan details",
  categories: "Category",
  recurring_rules: "Recurring rule",
  import_batches: "Import",
  journal_entries: "Transaction",
  attachments: "Attachment",
  budgets: "Budget",
  card_statements: "Card statement",
};

interface StorageInfo {
  persisted: boolean | null;
  usage: number | null;
}

/** Whether the browser promised to keep this data, and how much is stored. */
function useStorageInfo(): StorageInfo | null {
  const [info, setInfo] = useState<StorageInfo | null>(null);
  useEffect(() => {
    const storage = typeof navigator !== "undefined" ? navigator.storage : undefined;
    if (!storage) return;
    let live = true;
    Promise.all([storage.persisted?.().catch(() => null) ?? null, storage.estimate?.().catch(() => null) ?? null]).then(([persisted, estimate]) => {
      if (live) setInfo({ persisted: persisted ?? null, usage: estimate?.usage ?? null });
    });
    return () => {
      live = false;
    };
  }, []);
  return info;
}

function megabytes(bytes: number): string {
  return bytes < 1_000_000 ? `${Math.max(1, Math.round(bytes / 1000))} KB` : `${(bytes / 1_000_000).toFixed(1)} MB`;
}

/**
 * Shows what is waiting to sync, what the server refused and why, and any
 * conflicts. Nothing here is ever dropped without the person choosing to.
 */
export function SyncCenter() {
  const { db, engine, syncNow } = useSync();
  const { state, lastSyncedAt, error } = useSyncStatus();
  const [busy, setBusy] = useState(false);
  const storage = useStorageInfo();

  const outbox = useLiveQuery(async () => (db ? db.outbox.orderBy("seq").toArray() : []), [db]) ?? [];
  const conflicts = useLiveQuery(async () => (db ? db.conflicts.toArray() : []), [db]) ?? [];
  const pending = outbox.filter((o) => o.status !== "rejected");
  const rejected = outbox.filter((o) => o.status === "rejected");

  /** Sign in again without wiping this device, so unsynced changes are kept and sent afterwards. */
  async function signInAgain() {
    await supabase().auth.signOut({ scope: "local" }).catch(() => {});
    window.location.replace("/sign-in/?again=1");
  }

  return (
    <Card id="sync" className="scroll-mt-24">
      <CardHeader>
        <div className="flex items-center justify-between gap-3">
          <CardTitle>Sync</CardTitle>
          <SyncBadge />
        </div>
        <CardDescription>
          {lastSyncedAt
            ? `Last synced ${formatDistanceToNow(new Date(lastSyncedAt), { addSuffix: true })}.`
            : "Not synced yet on this device."}{" "}
          {state === "offline" && "You're offline. Changes are saved here and will sync automatically."}
          {state === "error" && error && ` Last attempt failed: ${error}`}
          {state === "auth_required" && " Your session has ended. Sign in again to keep syncing; changes on this device are kept."}
        </CardDescription>
      </CardHeader>

      {state === "auth_required" && (
        <Button onClick={() => void signInAgain()}>
          <KeyRound /> Sign in again
        </Button>
      )}

      <Button
        variant="secondary"
        disabled={busy || !engine}
        onClick={async () => {
          setBusy(true);
          await syncNow();
          setBusy(false);
        }}
      >
        <RefreshCw className={busy ? "animate-spin" : undefined} /> Sync now
      </Button>

      {pending.length > 0 && (
        <div className="grid gap-2">
          <h3 className="text-sm font-medium">Waiting to sync ({pending.length})</h3>
          <ul className="divide-y rounded-xl border text-sm">
            {pending.map((o) => (
              <li key={o.seq} className="flex justify-between gap-3 px-3.5 py-2.5">
                <span>{ENTITY_LABEL[o.entity] ?? o.entity} {o.op === "delete" ? "deleted" : "saved"}</span>
                <span className="text-muted-foreground">{formatDistanceToNow(new Date(o.created_at), { addSuffix: true })}</span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {rejected.length > 0 && (
        <div className="grid gap-2">
          <h3 className="flex items-center gap-2 text-sm font-medium text-destructive">
            <AlertTriangle className="size-4" /> Not accepted by the server ({rejected.length})
          </h3>
          <ul className="divide-y rounded-xl border text-sm">
            {rejected.map((o) => (
              <li key={o.seq} className="flex flex-col gap-2 px-3.5 py-3">
                <span className="font-medium">{ENTITY_LABEL[o.entity] ?? o.entity}</span>
                <span className="text-muted-foreground">{o.error}</span>
                <Button size="sm" variant="outline" className="self-start" onClick={() => engine?.discardRejected(o.seq!)}>
                  Discard this change
                </Button>
              </li>
            ))}
          </ul>
        </div>
      )}

      {conflicts.length > 0 && (
        <div className="grid gap-2">
          <h3 className="flex items-center gap-2 text-sm font-medium">
            <GitMerge className="size-4" /> Changed on two devices ({conflicts.length})
          </h3>
          <ul className="divide-y rounded-xl border" data-testid="conflict-list">
            {conflicts.map((c) => <ConflictCard key={c.id} conflict={c} />)}
          </ul>
        </div>
      )}

      {storage && (
        <p className="flex items-start gap-2 text-xs text-muted-foreground" data-testid="storage-status">
          <HardDrive className="mt-px size-3.5 shrink-0" />
          <span>
            {storage.usage != null ? `${megabytes(storage.usage)} stored on this device. ` : ""}
            {storage.persisted
              ? "The browser keeps this data even when space runs low."
              : "The browser may clear this data if space runs low; everything synced is safe in the cloud. Adding the app to your Home Screen helps keep it."}
          </span>
        </p>
      )}
    </Card>
  );
}
