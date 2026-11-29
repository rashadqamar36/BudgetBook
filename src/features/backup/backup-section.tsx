"use client";

import { DatabaseBackup, Download, Loader2, Upload } from "lucide-react";
import { useRef, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import type { BudgetBookDB } from "@/data/local/db";
import { useAuth } from "@/features/auth/auth-provider";
import { saveFile } from "@/features/reports/save-file";
import { useSync, useSyncStatus } from "@/features/sync/sync-provider";
import { BackupError, makeBackup, openBackup, planRestore, sealBackup, type RestorePlan } from "./backup";

async function readBackupSource(db: BudgetBookDB) {
  const [profile, accounts, credit_card_details, loan_details, categories, recurring_rules, budgets, journal_entries, postings, attachments] = await Promise.all([
    db.profiles.toCollection().first(),
    db.accounts.toArray(),
    db.credit_card_details.toArray(),
    db.loan_details.toArray(),
    db.categories.toArray(),
    db.recurring_rules.toArray(),
    db.budgets.toArray(),
    db.journal_entries.toArray(),
    db.postings.toArray(),
    db.attachments.toArray(),
  ]);
  return { profile: profile ?? null, accounts, credit_card_details, loan_details, categories, recurring_rules, budgets, journal_entries, postings, attachments };
}

function describePlan(plan: RestorePlan): string {
  const c = plan.counts;
  const parts = [
    `${c.accounts} account${c.accounts === 1 ? "" : "s"}`,
    `${c.transactions} transaction${c.transactions === 1 ? "" : "s"}`,
    c.categories ? `${c.categories} categor${c.categories === 1 ? "y" : "ies"}` : null,
    c.budgets ? `${c.budgets} budget${c.budgets === 1 ? "" : "s"}` : null,
    c.recurring ? `${c.recurring} recurring` : null,
  ].filter(Boolean);
  return parts.join(", ");
}

/**
 * Download everything as one file, or restore a file into a new, empty account.
 * Restoring goes through the normal write path, so it works offline and syncs after.
 */
export function BackupSection() {
  const { user } = useAuth();
  const { db, write, syncNow } = useSync();
  const { pending } = useSyncStatus();
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState<"backup" | "restore" | null>(null);
  const [plan, setPlan] = useState<{ plan: RestorePlan; name: string } | null>(null);
  const [progress, setProgress] = useState<string | null>(null);

  async function backup() {
    if (!db) return;
    setBusy("backup");
    try {
      const now = new Date();
      const file = makeBackup(await readBackupSource(db), now.toISOString());
      const blob = new Blob([await sealBackup(file)], { type: "application/json" });
      const result = await saveFile(blob, `budgetbook-backup-${now.toISOString().slice(0, 10)}.json`);
      if (result !== "cancelled") toast.success(pending > 0 ? "Backup ready. It includes changes not synced yet." : "Backup ready");
    } catch (e) {
      toast.error(e instanceof Error ? `Could not make a backup: ${e.message}` : "Could not make a backup.");
    } finally {
      setBusy(null);
    }
  }

  async function choose(file: File) {
    if (!db || !user) return;
    try {
      const backupFile = await openBackup(await file.text());
      const [accounts, categories, entries] = await Promise.all([
        db.accounts.toArray(),
        db.categories.toArray(),
        db.journal_entries.filter((e) => !e.deleted_at).count(),
      ]);
      setPlan({ plan: planRestore(backupFile, { userId: user.id, accounts, categories, entryCount: entries }), name: file.name });
    } catch (e) {
      toast.error(e instanceof BackupError ? e.message : "Could not read this file.");
    }
  }

  async function restore() {
    if (!plan) return;
    setBusy("restore");
    const { writes } = plan.plan;
    try {
      for (let i = 0; i < writes.length; i++) {
        await write(writes[i]);
        if (i % 20 === 0) setProgress(`Restoring ${i + 1} of ${writes.length}`);
      }
      setPlan(null);
      toast.success("Backup restored");
      await syncNow();
    } catch (e) {
      toast.error(e instanceof Error ? `Restore stopped: ${e.message}. What was restored is kept.` : "Restore stopped.");
    } finally {
      setProgress(null);
      setBusy(null);
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2"><DatabaseBackup className="size-5" /> Backup and restore</CardTitle>
        <CardDescription>
          Your data is already kept in your cloud account. A backup is an extra copy you keep yourself: one file with every
          account, transaction, budget and recurring item. Receipt photos stay in the cloud and are not in the file.
        </CardDescription>
      </CardHeader>
      <div className="flex flex-wrap gap-2">
        <Button variant="outline" disabled={busy != null || !db} onClick={() => void backup()}>
          {busy === "backup" ? <Loader2 className="animate-spin" /> : <Download />} Download backup
        </Button>
        <Button variant="outline" disabled={busy != null || !db} onClick={() => input.current?.click()}>
          <Upload /> Restore a backup
        </Button>
        <input
          ref={input}
          type="file"
          accept="application/json,.json"
          className="hidden"
          aria-label="Backup file"
          onChange={(e) => {
            const f = e.target.files?.[0];
            e.target.value = "";
            if (f) void choose(f);
          }}
        />
      </div>
      {plan && (
        <div role="alert" className="flex flex-col gap-3 rounded-xl border p-3.5 text-sm" data-testid="restore-plan">
          <p>
            <span className="font-medium">{plan.name}</span> has {describePlan(plan.plan)}. They will be added to this
            account and synced.
            {plan.plan.receiptsLeftOut > 0 && ` ${plan.plan.receiptsLeftOut} receipt photo${plan.plan.receiptsLeftOut === 1 ? " is" : "s are"} not in the file.`}
          </p>
          <div className="flex flex-wrap gap-2">
            <Button disabled={busy != null} onClick={() => void restore()}>
              {busy === "restore" && <Loader2 className="animate-spin" />} {progress ?? "Restore"}
            </Button>
            <Button variant="ghost" disabled={busy != null} onClick={() => setPlan(null)}>Cancel</Button>
          </div>
        </div>
      )}
    </Card>
  );
}
