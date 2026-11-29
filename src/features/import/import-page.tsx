"use client";

import { useLiveQuery } from "dexie-react-hooks";
import { ChevronLeft, FileUp, Loader2, Undo2 } from "lucide-react";
import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import { formatDay } from "@/domain/periods";
import { useLedger } from "@/features/ledger/use-ledger";
import { useMoney } from "@/features/profile/use-money";
import { useSync } from "@/features/sync/sync-provider";
import { cn } from "@/lib/utils";
import {
  DATE_FORMATS,
  guessMapping,
  headersOf,
  ImportError,
  importHashes,
  MAX_FILE_BYTES,
  mappingProblem,
  parseCsv,
  readRows,
  type ColumnMapping,
  type DateFormat,
} from "./csv";
import {
  canImportInto,
  classifyRows,
  KIND_LABEL,
  kindsFor,
  NEEDS_CATEGORY,
  otherAccountsFor,
  planImport,
  planUndo,
  suggestChoices,
  withKind,
  type RowChoice,
  type RowStatus,
} from "./plan";

const mappingKey = (accountId: string) => `import_mapping:${accountId}`;
type SavedMapping = { headers: string; mapping: ColumnMapping };

function ColumnSelect({ id, label, value, headers, onChange, optional }: { id: string; label: string; value: number | null; headers: string[]; optional?: boolean; onChange: (v: number | null) => void }) {
  return (
    <div className="grid grid-cols-1 gap-1.5">
      <Label htmlFor={id}>{label}</Label>
      <NativeSelect id={id} value={value ?? ""} onChange={(e) => onChange(e.target.value === "" ? null : Number(e.target.value))}>
        <option value="">{optional ? "Not in the file" : "Choose a column"}</option>
        {headers.map((h, i) => <option key={i} value={i}>{h}</option>)}
      </NativeSelect>
    </div>
  );
}

function StatusBadge({ status }: { status: RowStatus }) {
  if (status.status === "imported") return <Badge>Already imported</Badge>;
  if (status.status === "possible") return <Badge variant="warning">Possible duplicate</Badge>;
  return null;
}

/**
 * Import a bank or card statement saved as CSV: choose the account and the file,
 * match the columns, check each row, then import. The file is read on this device
 * and never uploaded; the transactions go through the normal write path, so they
 * work offline and sync after.
 */
export function ImportPage() {
  const { db, write, syncNow } = useSync();
  const ledger = useLedger();
  const { money } = useMoney();
  const input = useRef<HTMLInputElement>(null);
  const [accountId, setAccountId] = useState("");
  const [file, setFile] = useState<{ name: string; cells: string[][] } | null>(null);
  const [mapping, setMapping] = useState<ColumnMapping | null>(null);
  const [hashed, setHashed] = useState<{ rows: unknown; accountId: string; hashes: Map<number, string> } | null>(null);
  const [overrides, setOverrides] = useState<Map<number, RowChoice>>(new Map());
  const [busy, setBusy] = useState<string | null>(null);
  const batches = useLiveQuery(async () => (db ? db.import_batches.toArray() : []), [db]);

  const targets = useMemo(() => (ledger ? ledger.accounts.filter(canImportInto).sort((a, b) => a.sort_order - b.sort_order) : []), [ledger]);
  const account = targets.find((a) => a.id === accountId) ?? null;
  const headers = useMemo(() => (file && mapping ? headersOf(file.cells, mapping.hasHeader) : []), [file, mapping]);
  const rows = useMemo(() => (file && mapping ? readRows(file.cells, mapping) : []), [file, mapping]);

  useEffect(() => {
    let live = true;
    if (account && rows.length) void importHashes(account.id, rows).then((h) => live && setHashed({ rows, accountId: account.id, hashes: h }));
    return () => {
      live = false;
    };
  }, [account, rows]);
  const hashes = hashed && account && hashed.rows === rows && hashed.accountId === account.id ? hashed.hashes : null;

  const statuses = useMemo(() => {
    if (!ledger || !account || !hashes) return null;
    const batchAccount = new Map((batches ?? []).map((b) => [b.id, String(b.account_id)]));
    return classifyRows(rows, hashes, account.id, { entries: ledger.entries, postings: ledger.postings, batches: batchAccount });
    // the ledger changes while importing; statuses are fixed for the file once worked out
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [account, hashes, rows]);

  const suggested = useMemo(
    () => (ledger && account && statuses ? suggestChoices(rows, statuses, account, ledger) : new Map<number, RowChoice>()),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [statuses],
  );
  const choices = useMemo(() => new Map([...suggested].map(([line, c]) => [line, overrides.get(line) ?? c])), [suggested, overrides]);

  async function chooseFile(f: File) {
    if (!db || !account) return;
    if (f.size > MAX_FILE_BYTES) return void toast.error("This file is over 2 MB. Export a shorter date range.");
    try {
      const cells = parseCsv(await f.text());
      const saved = await db.getMeta<SavedMapping | null>(mappingKey(account.id), null);
      const guess = guessMapping(cells);
      const signature = headersOf(cells, guess.hasHeader).join("|");
      setMapping(saved && saved.headers === signature ? saved.mapping : guess);
      setOverrides(new Map());
      setFile({ name: f.name, cells });
    } catch (e) {
      toast.error(e instanceof ImportError ? e.message : "Could not read this file. Save the statement as CSV and try again.");
    }
  }

  const plan = useMemo(() => {
    if (!account || !ledger || !file || !mapping || !hashes || !statuses) return null;
    return planImport({ account, fileName: file.name, mapping, rows, hashes, statuses, choices, accounts: ledger.accounts, categories: ledger.categories });
  }, [account, ledger, file, mapping, rows, hashes, statuses, choices]);

  async function runImport() {
    if (!plan || !db || !account || !file || !mapping || plan.errors.size || !plan.count) return;
    setBusy("import");
    try {
      for (let i = 0; i < plan.writes.length; i++) {
        await write(plan.writes[i]);
        if (i % 20 === 0) setBusy(`Importing ${Math.max(1, i)} of ${plan.count}`);
      }
      await db.setMeta(mappingKey(account.id), { headers: headersOf(file.cells, mapping.hasHeader).join("|"), mapping } satisfies SavedMapping);
      toast.success(`Imported ${plan.count} transaction${plan.count === 1 ? "" : "s"}`);
      setFile(null);
      setMapping(null);
      setOverrides(new Map());
      await syncNow();
    } catch (e) {
      toast.error(e instanceof Error ? `Import stopped: ${e.message}. What was imported is kept.` : "Import stopped.");
    } finally {
      setBusy(null);
    }
  }

  async function undo(batchId: string) {
    if (!ledger) return;
    setBusy(`undo:${batchId}`);
    try {
      for (const w of planUndo(batchId, ledger.entries)) await write(w);
      toast.success("Import undone");
      await syncNow();
    } finally {
      setBusy(null);
    }
  }

  const setChoice = (line: number, c: RowChoice) => setOverrides((m) => new Map(m).set(line, c));
  const set = (patch: Partial<ColumnMapping>) => setMapping((m) => (m ? { ...m, ...patch } : m));
  const counts = useMemo(() => {
    const c = { imported: 0, possible: 0, problem: 0 };
    for (const s of statuses?.values() ?? []) if (s.status !== "new") c[s.status]++;
    return c;
  }, [statuses]);
  const ticked = (plan?.count ?? 0) + (plan?.errors.size ?? 0);
  const recent = (batches ?? []).filter((b) => !b.deleted_at).sort((a, b) => String(b.created_at ?? "~").localeCompare(String(a.created_at ?? "~"))).slice(0, 5);

  if (!ledger) return null;
  const expenseCats = ledger.categories.filter((c) => c.kind === "expense" && !c.deleted_at && !c.archived_at);
  const incomeCats = ledger.categories.filter((c) => c.kind === "income" && !c.deleted_at && !c.archived_at);

  return (
    <div className="flex flex-col gap-4">
      <Link href="/settings/" className="flex items-center gap-1 self-start text-sm font-medium text-muted-foreground">
        <ChevronLeft className="size-4" /> Settings
      </Link>
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2"><FileUp className="size-5" /> Import a statement</CardTitle>
          <CardDescription>
            Download a statement from your bank or card as a CSV file, then bring it in here. The file is read on this
            device and is not uploaded. Rows you have already imported are skipped.
          </CardDescription>
        </CardHeader>
        <div className="grid grid-cols-1 gap-3">
          <div className="grid grid-cols-1 gap-1.5">
            <Label htmlFor="import-account">Account</Label>
            <NativeSelect id="import-account" value={accountId} disabled={!!file} onChange={(e) => setAccountId(e.target.value)}>
              <option value="">Choose the account this statement is for</option>
              {targets.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
            </NativeSelect>
          </div>
          {!file ? (
            <Button variant="outline" className="justify-self-start" disabled={!account} onClick={() => input.current?.click()}>
              <FileUp /> Choose a CSV file
            </Button>
          ) : (
            <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
              <span className="min-w-0 truncate font-medium">{file.name}</span>
              <Button variant="ghost" size="sm" disabled={busy != null} onClick={() => { setFile(null); setMapping(null); }}>Choose another file</Button>
            </div>
          )}
          <input
            ref={input}
            type="file"
            accept=".csv,text/csv,text/plain"
            className="hidden"
            aria-label="CSV file"
            onChange={(e) => {
              const f = e.target.files?.[0];
              e.target.value = "";
              if (f) void chooseFile(f);
            }}
          />
        </div>
      </Card>

      {file && mapping && (
        <Card>
          <CardHeader>
            <CardTitle>Match the columns</CardTitle>
            <CardDescription>BudgetBook guessed these from the headings. Change any that are wrong.</CardDescription>
          </CardHeader>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <ColumnSelect id="map-date" label="Date" value={mapping.date} headers={headers} onChange={(v) => set({ date: v })} />
            <div className="grid grid-cols-1 gap-1.5">
              <Label htmlFor="map-date-format">Date format</Label>
              <NativeSelect id="map-date-format" value={mapping.dateFormat} onChange={(e) => set({ dateFormat: e.target.value as DateFormat })}>
                {(Object.keys(DATE_FORMATS) as DateFormat[]).map((f) => <option key={f} value={f}>{DATE_FORMATS[f]}</option>)}
              </NativeSelect>
            </div>
            <ColumnSelect id="map-description" label="Description" optional value={mapping.description} headers={headers} onChange={(v) => set({ description: v })} />
            <ColumnSelect id="map-reference" label="Reference" optional value={mapping.reference} headers={headers} onChange={(v) => set({ reference: v })} />
            <ColumnSelect id="map-amount" label="Amount (one column)" optional value={mapping.amount} headers={headers} onChange={(v) => set({ amount: v, ...(v != null ? { debit: null, credit: null } : {}) })} />
            {mapping.amount != null ? (
              <div className="grid grid-cols-1 gap-1.5">
                <Label htmlFor="map-sign">Money out is shown as</Label>
                <NativeSelect id="map-sign" value={mapping.outIs} onChange={(e) => set({ outIs: e.target.value as ColumnMapping["outIs"] })}>
                  <option value="negative">A negative amount (-500)</option>
                  <option value="positive">A positive amount (500)</option>
                </NativeSelect>
              </div>
            ) : <span className="hidden sm:block" />}
            <ColumnSelect id="map-debit" label="Money out (debit)" optional value={mapping.debit} headers={headers} onChange={(v) => set({ debit: v, ...(v != null ? { amount: null } : {}) })} />
            <ColumnSelect id="map-credit" label="Money in (credit)" optional value={mapping.credit} headers={headers} onChange={(v) => set({ credit: v, ...(v != null ? { amount: null } : {}) })} />
            <label className="flex items-center gap-2 text-sm sm:col-span-2">
              <input type="checkbox" className="size-5 accent-primary" checked={mapping.hasHeader} onChange={(e) => set({ hasHeader: e.target.checked })} />
              The first row has the headings
            </label>
          </div>
          {mappingProblem(mapping) && <p role="alert" className="text-sm text-destructive">{mappingProblem(mapping)}</p>}
        </Card>
      )}

      {file && mapping && !mappingProblem(mapping) && statuses && account && (
        <Card className="gap-3">
          <CardHeader>
            <CardTitle>Check the rows</CardTitle>
            <CardDescription>
              Choose what each row is. Transfers and card payments move money between your accounts and are never counted
              as income or spending. Possible duplicates match a transaction already on this account and are left out
              unless you tick them.
            </CardDescription>
          </CardHeader>
          <ul className="-mx-1 flex flex-col divide-y" data-testid="import-rows">
            {rows.map((r) => {
              const st = statuses.get(r.line)!;
              const c = choices.get(r.line);
              const error = plan?.errors.get(r.line);
              const off = st.status === "problem" || st.status === "imported";
              return (
                <li key={r.line} className={cn("flex flex-col gap-2 px-1 py-3", off && "opacity-60")} data-testid="import-row">
                  <div className="flex items-start gap-3">
                    <input
                      type="checkbox"
                      className="mt-0.5 size-5 shrink-0 accent-primary"
                      aria-label={`Import row ${r.line}`}
                      disabled={off || !c}
                      checked={!!c?.include && !off}
                      onChange={(e) => c && setChoice(r.line, { ...c, include: e.target.checked })}
                    />
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-medium">{r.description || "No description"}</p>
                      <p className="text-xs text-muted-foreground">{r.date ? formatDay(r.date, "long") : `Line ${r.line}`}</p>
                    </div>
                    {r.amount != null && (
                      <span className={cn("shrink-0 text-sm font-semibold tabular-nums", r.amount > 0 && "text-success")}>
                        {r.amount > 0 ? "+" : "−"}{money(Math.abs(r.amount))}
                      </span>
                    )}
                  </div>
                  <div className="flex flex-wrap items-center gap-2 pl-8">
                    <StatusBadge status={st} />
                    {st.status === "problem" && <p className="text-xs text-destructive">Left out: {st.message}</p>}
                  </div>
                  {c && !off && c.include && r.amount != null && (
                    <div className="grid grid-cols-1 gap-2 pl-8 sm:grid-cols-2">
                      <NativeSelect aria-label={`What row ${r.line} is`} value={c.kind} onChange={(e) => setChoice(r.line, withKind(c, e.target.value as RowChoice["kind"], ledger.categories))}>
                        {kindsFor(account.kind, r.amount).map((k) => <option key={k} value={k}>{KIND_LABEL[k]}</option>)}
                      </NativeSelect>
                      {NEEDS_CATEGORY[c.kind] ? (
                        <NativeSelect aria-label={`Category for row ${r.line}`} value={c.categoryId ?? ""} onChange={(e) => setChoice(r.line, { ...c, categoryId: e.target.value || null })}>
                          <option value="">Choose a category</option>
                          {(NEEDS_CATEGORY[c.kind] === "income" ? incomeCats : expenseCats).map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
                        </NativeSelect>
                      ) : (
                        <NativeSelect aria-label={`Other account for row ${r.line}`} value={c.otherAccountId ?? ""} onChange={(e) => setChoice(r.line, { ...c, otherAccountId: e.target.value || null })}>
                          <option value="">{c.kind === "card_payment_out" ? "Choose the card" : "Choose the other account"}</option>
                          {otherAccountsFor(c.kind, account.id, ledger.accounts).map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
                        </NativeSelect>
                      )}
                      {error && <p role="alert" className="text-xs text-destructive sm:col-span-2">{error}</p>}
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
          <div className="flex flex-col gap-3 border-t pt-3">
            <p className="text-sm text-muted-foreground" data-testid="import-summary">
              {[
                `${ticked} to import`,
                counts.imported ? `${counts.imported} already imported` : null,
                counts.possible ? `${counts.possible} possible duplicate${counts.possible === 1 ? "" : "s"}` : null,
                counts.problem ? `${counts.problem} left out` : null,
              ].filter(Boolean).join(" · ")}
            </p>
            <Button className="self-start" disabled={busy != null || !plan?.count || (plan?.errors.size ?? 0) > 0} onClick={() => void runImport()}>
              {busy && !busy.startsWith("undo") && <Loader2 className="animate-spin" />}
              {busy && !busy.startsWith("undo") && busy !== "import" ? busy : `Import ${ticked} transaction${ticked === 1 ? "" : "s"}`}
            </Button>
          </div>
        </Card>
      )}

      {recent.length > 0 && (
        <Card className="gap-2">
          <CardHeader><CardTitle>Recent imports</CardTitle></CardHeader>
          <ul className="flex flex-col divide-y" data-testid="recent-imports">
            {recent.map((b) => (
              <li key={b.id} className="flex items-center justify-between gap-3 py-2.5 text-sm">
                <div className="min-w-0">
                  <p className="truncate font-medium">{String(b.file_name ?? "Statement")}</p>
                  <p className="text-xs text-muted-foreground">
                    {ledger.accountsById.get(String(b.account_id))?.name ?? "Account"} · {Number(b.row_count)} transaction{Number(b.row_count) === 1 ? "" : "s"}
                  </p>
                </div>
                {b.status === "undone" ? (
                  <Badge>Undone</Badge>
                ) : (
                  <Button variant="ghost" size="sm" disabled={busy != null} onClick={() => void undo(b.id)}>
                    {busy === `undo:${b.id}` ? <Loader2 className="animate-spin" /> : <Undo2 />} Undo
                  </Button>
                )}
              </li>
            ))}
          </ul>
        </Card>
      )}
    </div>
  );
}
