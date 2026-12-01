/**
 * Backup and restore. A backup is one JSON file with every account, card, loan,
 * category, budget, recurring rule and transaction (with its postings). Restoring
 * writes it into a new, empty account through the normal write path, so every row
 * is validated by the server like any other change, and balances come out identical.
 *
 * Ids are replaced on restore (ids are unique across all users), and every reference
 * is rewritten to match. Recurring occurrences get the ids their new rule would give
 * them, so the rule never records an occurrence twice. Receipt photos are not in the
 * file; the backup says how many were left out.
 */
import type { LocalWrite } from "@/data/local/mutations";
import { newId, recurrenceEntryId, recurrencePostingId } from "@/domain/ids";
import type { Account, Budget, Category, CreditCardDetails, JournalEntry, Posting, PostingInput, Profile, RecurringRule } from "@/domain/types";

export const BACKUP_FORMAT = "budgetbook-backup";
export const BACKUP_VERSION = 1;

type Row = Record<string, unknown> & { id: string };

export interface BackupFile {
  format: typeof BACKUP_FORMAT;
  version: number;
  exported_at: string;
  profile: Record<string, unknown>;
  accounts: Row[];
  credit_card_details: Row[];
  loan_details: Row[];
  categories: Row[];
  recurring_rules: Row[];
  budgets: Row[];
  journal_entries: (Row & { postings: PostingInput[] })[];
  /** Receipt photos stay in the cloud account; they are not in the file. */
  receipts_left_out: number;
  /** SHA-256 of the file without this field, so a damaged or edited file is caught before restoring. */
  checksum?: string;
}

async function sha256(text: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** The backup with its checksum, as the text to save. */
export async function sealBackup(file: BackupFile): Promise<string> {
  const { checksum: _c, ...body } = file;
  void _c;
  return JSON.stringify({ ...body, checksum: await sha256(JSON.stringify(body)) });
}

/** Read, check and verify a saved backup. Throws BackupError with a message for the person. */
export async function openBackup(text: string): Promise<BackupFile> {
  const file = parseBackup(text);
  const { checksum, ...body } = file;
  if (!checksum || checksum !== (await sha256(JSON.stringify(body)))) {
    throw new BackupError("This backup has been changed or damaged since it was made, so it cannot be restored.");
  }
  return file;
}

export interface BackupSource {
  profile: Partial<Profile> | null;
  accounts: Account[];
  credit_card_details: CreditCardDetails[] | Row[];
  loan_details: Row[];
  categories: Category[];
  recurring_rules: RecurringRule[] | Row[];
  budgets: Budget[] | Row[];
  journal_entries: JournalEntry[];
  postings: Posting[];
  attachments: Row[];
}

/** Fields the server owns or the device keeps for itself; never in a backup. */
const DROP = new Set(["user_id", "version", "change_seq", "created_at", "updated_at", "last_device_id", "deleted_at", "class", "_pending", "_server"]);
const PROFILE_KEYS = ["display_name", "base_currency", "locale", "timezone", "money_format", "week_start", "reminder_days_before"] as const;

function clean(row: object): Row {
  return Object.fromEntries(Object.entries(row).filter(([k]) => !DROP.has(k))) as Row;
}
const live = <T extends object>(rows: T[]) => rows.filter((r) => !(r as { deleted_at?: unknown }).deleted_at);

export function makeBackup(src: BackupSource, exportedAt: string): BackupFile {
  const byEntry = new Map<string, PostingInput[]>();
  for (const p of src.postings) {
    const list = byEntry.get(p.entry_id) ?? [];
    list.push({ id: p.id, account_id: p.account_id ?? null, category_id: p.category_id ?? null, amount: p.amount, currency: p.currency, memo: p.memo ?? null });
    byEntry.set(p.entry_id, list);
  }
  const profile = src.profile ? Object.fromEntries(PROFILE_KEYS.filter((k) => k in src.profile!).map((k) => [k, src.profile![k]])) : {};
  return {
    format: BACKUP_FORMAT,
    version: BACKUP_VERSION,
    exported_at: exportedAt,
    profile,
    accounts: live(src.accounts).map(clean),
    credit_card_details: live(src.credit_card_details as Row[]).map(clean),
    loan_details: live(src.loan_details).map(clean),
    categories: live(src.categories).map(clean),
    recurring_rules: live(src.recurring_rules as Row[]).map(clean),
    budgets: live(src.budgets as Row[]).map(clean),
    journal_entries: live(src.journal_entries).map((e) => ({ ...clean(e), postings: byEntry.get(e.id) ?? [] })),
    receipts_left_out: live(src.attachments).length,
  };
}

export class BackupError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "BackupError";
  }
}

/** Read and check a backup file. Throws BackupError with a message for the person. */
export function parseBackup(text: string): BackupFile {
  let data: BackupFile;
  try {
    data = JSON.parse(text);
  } catch {
    throw new BackupError("This file is not a BudgetBook backup.");
  }
  if (!data || data.format !== BACKUP_FORMAT) throw new BackupError("This file is not a BudgetBook backup.");
  if (typeof data.version !== "number" || data.version > BACKUP_VERSION) throw new BackupError("This backup was made by a newer version of BudgetBook. Update the app and try again.");
  for (const key of ["accounts", "credit_card_details", "loan_details", "categories", "recurring_rules", "budgets", "journal_entries"] as const) {
    if (!Array.isArray(data[key])) throw new BackupError("This backup is incomplete.");
  }
  const accounts = new Set(data.accounts.map((a) => a.id));
  const categories = new Set(data.categories.map((c) => c.id));
  for (const e of data.journal_entries) {
    if (!Array.isArray(e.postings) || e.postings.length < 2) throw new BackupError("A transaction in this backup has no lines.");
    const sums = new Map<string, number>();
    for (const p of e.postings) {
      if (!Number.isSafeInteger(p.amount)) throw new BackupError("A transaction in this backup has an invalid amount.");
      if (p.account_id ? !accounts.has(p.account_id) : !p.category_id || !categories.has(p.category_id)) throw new BackupError("A transaction in this backup refers to a missing account or category.");
      sums.set(p.currency, (sums.get(p.currency) ?? 0) + p.amount);
    }
    if ([...sums.values()].some((s) => s !== 0)) throw new BackupError("A transaction in this backup does not balance.");
  }
  return data;
}

export interface RestoreTarget {
  userId: string;
  accounts: Pick<Account, "id" | "kind" | "is_system" | "deleted_at">[];
  categories: Pick<Category, "id" | "kind" | "name" | "parent_id" | "system_key" | "deleted_at">[];
  entryCount: number;
}

export interface RestorePlan {
  writes: LocalWrite[];
  counts: { accounts: number; categories: number; transactions: number; budgets: number; recurring: number };
  receiptsLeftOut: number;
}

/** Only into an account with no accounts or transactions of its own yet, so nothing is mixed or doubled. */
export function canRestoreInto(target: RestoreTarget): boolean {
  return target.entryCount === 0 && !target.accounts.some((a) => !a.is_system && !a.deleted_at);
}

export function planRestore(backup: BackupFile, target: RestoreTarget): RestorePlan {
  if (!canRestoreInto(target)) throw new BackupError("Restore works into a new, empty account. This account already has accounts or transactions.");
  const ids = new Map<string, string>();
  const map = (id: unknown) => (typeof id === "string" ? ids.get(id) ?? null : null);
  const writes: LocalWrite[] = [];
  const counts = { accounts: 0, categories: 0, transactions: 0, budgets: 0, recurring: 0 };

  // ---- profile settings ----
  if (Object.keys(backup.profile ?? {}).length) writes.push({ entity: "profiles", op: "upsert", id: target.userId, data: { ...backup.profile } });

  // ---- categories: reuse this account's built-in ones, add the rest (main ones first) ----
  const liveTargetCats = target.categories.filter((c) => !c.deleted_at);
  const key = (kind: unknown, name: unknown, parent: string | null) => `${kind}|${String(name).trim().toLowerCase()}|${parent ?? ""}`;
  const existing = new Map(liveTargetCats.map((c) => [key(c.kind, c.name, c.parent_id), c.id]));
  const bySystemKey = new Map(liveTargetCats.filter((c) => c.system_key).map((c) => [c.system_key!, c.id]));
  const cats = [...backup.categories].sort((a, b) => Number(!!a.parent_id) - Number(!!b.parent_id));
  for (const c of cats) {
    const parent = c.parent_id ? map(c.parent_id) : null;
    const match = (c.system_key ? bySystemKey.get(String(c.system_key)) : undefined) ?? existing.get(key(c.kind, c.name, parent));
    if (match) {
      ids.set(c.id, match);
      continue;
    }
    if (c.is_system) throw new BackupError("This account is missing a built-in category. Wait for it to finish syncing and try again.");
    const id = newId();
    ids.set(c.id, id);
    const { id: _old, is_system: _s, system_key: _k, ...fields } = c;
    void _old; void _s; void _k;
    writes.push({ entity: "categories", op: "upsert", id, data: { ...fields, parent_id: parent } });
    counts.categories++;
  }

  // ---- accounts: built-in ones (equity) map to this account's ----
  for (const a of backup.accounts) {
    if (a.is_system) {
      const own = target.accounts.find((t) => t.is_system && !t.deleted_at && t.kind === a.kind);
      if (!own) throw new BackupError("This account is still being set up. Wait for it to finish syncing and try again.");
      ids.set(a.id, own.id);
      continue;
    }
    const id = newId();
    ids.set(a.id, id);
    const { id: _old, is_system: _s, ...fields } = a;
    void _old; void _s;
    writes.push({ entity: "accounts", op: "upsert", id, data: fields });
    counts.accounts++;
  }
  // card and loan details share their account's id
  for (const entity of ["credit_card_details", "loan_details"] as const) {
    for (const d of backup[entity]) {
      const id = map(d.id);
      if (!id) continue;
      const { id: _old, ...fields } = d;
      void _old;
      writes.push({ entity, op: "upsert", id, data: fields });
    }
  }

  const remapLines = (lines: PostingInput[], lineId: (i: number) => string) =>
    lines.map((p, i) => ({
      id: lineId(i),
      account_id: p.account_id ? map(p.account_id) : null,
      category_id: p.category_id ? map(p.category_id) : null,
      amount: p.amount,
      currency: p.currency,
      memo: p.memo ?? null,
    }));

  // ---- recurring rules ----
  for (const r of backup.recurring_rules) {
    const id = newId();
    ids.set(r.id, id);
    const { id: _old, template, ...fields } = r as Row & { template: { postings?: PostingInput[] } & Record<string, unknown> };
    void _old;
    writes.push({
      entity: "recurring_rules", op: "upsert", id,
      data: { ...fields, template: { ...template, postings: remapLines(template?.postings ?? [], () => newId()) } },
    });
    counts.recurring++;
  }

  // ---- budgets ----
  for (const b of backup.budgets) {
    const category = map(b.category_id);
    if (!category) continue;
    const { id: _old, ...fields } = b;
    void _old;
    writes.push({ entity: "budgets", op: "upsert", id: newId(), data: { ...fields, category_id: category } });
    counts.budgets++;
  }

  // ---- transactions, oldest first ----
  const entries = [...backup.journal_entries].sort((a, b) => String(a.occurred_on).localeCompare(String(b.occurred_on)));
  for (const e of entries) {
    const rule = e.recurring_rule_id ? map(e.recurring_rule_id) : null;
    const date = typeof e.recurrence_date === "string" ? e.recurrence_date : null;
    const id = rule && date ? recurrenceEntryId(rule, date) : newId();
    const { id: _old, postings, ...fields } = e;
    void _old;
    writes.push({
      entity: "journal_entries", op: "upsert", id,
      data: {
        ...fields,
        recurring_rule_id: rule,
        recurrence_date: rule ? date : null,
        import_batch_id: null,
        postings: remapLines(postings, (i) => (rule && date ? recurrencePostingId(id, i) : newId())),
      },
    });
    counts.transactions++;
  }

  return { writes, counts, receiptsLeftOut: backup.receipts_left_out ?? 0 };
}
