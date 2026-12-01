/**
 * From statement rows to transactions. Each row becomes one entry of the kind the
 * person chose, built and checked by the same posting rules as Quick Add, so an
 * import can never count a transfer or a card payment as income or spending.
 *
 * Duplicates: a row already imported into this account (same fingerprint) cannot be
 * imported again. A row that matches a transaction already on the account (same
 * amount, within 3 days), for example one typed in by hand or a card payment that
 * came in with the bank statement, is a possible duplicate and is left out unless
 * the person ticks it.
 */
import type { LocalWrite } from "@/data/local/mutations";
import { newId } from "@/domain/ids";
import { daysBetween } from "@/domain/periods";
import { buildPostings, validateEntry, type EntryDraft } from "@/domain/posting-rules";
import { CASH_LIKE_KINDS, type Account, type Category, type EntryType, type JournalEntry, type Posting } from "@/domain/types";
import { validationContext } from "@/features/quick-add/prepare";
import { normalizeDescription, type ColumnMapping, type StatementRow } from "./csv";

export type ImportKind =
  | "expense"
  | "transfer_out"
  | "card_payment_out"
  | "income"
  | "transfer_in"
  | "card_purchase"
  | "card_refund"
  | "card_payment_in";

export const KIND_LABEL: Record<ImportKind, string> = {
  expense: "Spending",
  transfer_out: "Transfer to an account",
  card_payment_out: "Card payment",
  income: "Income",
  transfer_in: "Transfer from an account",
  card_purchase: "Card purchase",
  card_refund: "Refund",
  card_payment_in: "Payment to this card",
};

/** Which kinds need a category (the rest need the other account). */
export const NEEDS_CATEGORY: Record<ImportKind, "expense" | "income" | null> = {
  expense: "expense",
  transfer_out: null,
  card_payment_out: null,
  income: "income",
  transfer_in: null,
  card_purchase: "expense",
  card_refund: "expense",
  card_payment_in: null,
};

/** Accounts a statement can be imported into: bank, savings, cash, wallets and cards. */
export function canImportInto(account: Pick<Account, "kind" | "archived_at" | "deleted_at" | "is_system">): boolean {
  return !account.deleted_at && !account.archived_at && !account.is_system && (CASH_LIKE_KINDS.includes(account.kind) || account.kind === "credit_card");
}

export function kindsFor(accountKind: Account["kind"], amount: number): ImportKind[] {
  const card = accountKind === "credit_card";
  if (amount < 0) return card ? ["card_purchase"] : ["expense", "transfer_out", "card_payment_out"];
  return card ? ["card_payment_in", "card_refund"] : ["income", "transfer_in"];
}

/** The other accounts a kind can point to. */
export function otherAccountsFor(kind: ImportKind, accountId: string, accounts: Account[]): Account[] {
  const usable = accounts.filter((a) => a.id !== accountId && !a.deleted_at && !a.archived_at && !a.is_system);
  if (kind === "card_payment_out") return usable.filter((a) => a.kind === "credit_card");
  if (kind === "transfer_out" || kind === "transfer_in" || kind === "card_payment_in") return usable.filter((a) => CASH_LIKE_KINDS.includes(a.kind));
  return [];
}

// ---------------------------------------------------------------------------
// Duplicates
// ---------------------------------------------------------------------------

export type RowStatus =
  | { status: "new" }
  | { status: "imported" }
  | { status: "possible"; entryId: string }
  | { status: "problem"; message: string };

export const DUPLICATE_WINDOW_DAYS = 3;

type LiveEntry = Pick<JournalEntry, "id" | "occurred_on" | "import_hash" | "import_batch_id" | "deleted_at" | "status">;

export function classifyRows(
  rows: StatementRow[],
  hashes: Map<number, string>,
  accountId: string,
  ledger: {
    entries: LiveEntry[];
    postings: Pick<Posting, "entry_id" | "account_id" | "amount">[];
    /** import batch id -> the account its statement was for */
    batches: Map<string, string>;
  },
): Map<number, RowStatus> {
  const live = ledger.entries.filter((e) => !e.deleted_at && e.status !== "void");
  const importedHashes = new Set(live.map((e) => e.import_hash).filter(Boolean));
  const byId = new Map(live.map((e) => [e.id, e]));
  // What each live entry did to this account. Rows imported from this account's own
  // statements are matched by fingerprint only: a second coffee is not a duplicate.
  const candidates = ledger.postings
    .filter((p) => p.account_id === accountId && byId.has(p.entry_id))
    .map((p) => ({ entry: byId.get(p.entry_id)!, amount: p.amount }))
    .filter((x) => !x.entry.import_batch_id || ledger.batches.get(x.entry.import_batch_id) !== accountId);
  const used = new Set<string>();
  const out = new Map<number, RowStatus>();
  for (const r of rows) {
    if (r.problem || !r.date || r.amount == null) {
      out.set(r.line, { status: "problem", message: r.problem ?? "This row cannot be read." });
      continue;
    }
    const hash = hashes.get(r.line);
    if (hash && importedHashes.has(hash)) {
      out.set(r.line, { status: "imported" });
      continue;
    }
    const gap = (x: { entry: LiveEntry }) => Math.abs(daysBetween(x.entry.occurred_on, r.date!));
    const match = candidates
      .filter((x) => !used.has(x.entry.id) && x.amount === r.amount && gap(x) <= DUPLICATE_WINDOW_DAYS)
      .sort((a, b) => gap(a) - gap(b))[0];
    if (match) {
      used.add(match.entry.id);
      out.set(r.line, { status: "possible", entryId: match.entry.id });
    } else out.set(r.line, { status: "new" });
  }
  return out;
}

// ---------------------------------------------------------------------------
// Choices
// ---------------------------------------------------------------------------

export interface RowChoice {
  include: boolean;
  kind: ImportKind;
  categoryId: string | null;
  otherAccountId: string | null;
}

function usableCategories(categories: Category[], kind: "expense" | "income"): Category[] {
  return categories.filter((c) => c.kind === kind && !c.deleted_at && !c.archived_at);
}

export function defaultCategory(categories: Category[], kind: "expense" | "income"): string | null {
  const list = usableCategories(categories, kind);
  const other = list.find((c) => c.is_system && (kind === "expense" ? c.name === "Other" : c.name === "Other Income"));
  return (other ?? list[0])?.id ?? null;
}

/**
 * A first choice for every row: new rows are ticked, possible duplicates are not.
 * The category is the one used last time for the same description on this account,
 * otherwise "Other" / "Other Income".
 */
export function suggestChoices(
  rows: StatementRow[],
  statuses: Map<number, RowStatus>,
  account: Pick<Account, "id" | "kind">,
  ledger: { entries: Pick<JournalEntry, "id" | "description" | "occurred_on" | "deleted_at">[]; postings: Pick<Posting, "entry_id" | "account_id" | "category_id">[]; categories: Category[] },
): Map<number, RowChoice> {
  const usable = new Set(ledger.categories.filter((c) => !c.deleted_at && !c.archived_at).map((c) => c.id));
  const kindOf = new Map(ledger.categories.map((c) => [c.id, c.kind]));
  const memory = new Map<string, string>(); // "expense|coffee shop" -> category id
  const onAccount = new Set(ledger.postings.filter((p) => p.account_id === account.id).map((p) => p.entry_id));
  const byEntry = new Map<string, string[]>();
  for (const p of ledger.postings) if (p.category_id) byEntry.set(p.entry_id, [...(byEntry.get(p.entry_id) ?? []), p.category_id]);
  const past = ledger.entries.filter((e) => !e.deleted_at && e.description && onAccount.has(e.id)).sort((a, b) => a.occurred_on.localeCompare(b.occurred_on));
  for (const e of past) {
    const cats = byEntry.get(e.id) ?? [];
    if (cats.length !== 1 || !usable.has(cats[0])) continue;
    memory.set(`${kindOf.get(cats[0])}|${normalizeDescription(e.description!)}`, cats[0]);
  }
  const fallback = { expense: defaultCategory(ledger.categories, "expense"), income: defaultCategory(ledger.categories, "income") };

  const out = new Map<number, RowChoice>();
  for (const r of rows) {
    const st = statuses.get(r.line);
    if (!st || st.status === "problem" || r.amount == null) continue;
    const kind = kindsFor(account.kind, r.amount)[0];
    const catKind = NEEDS_CATEGORY[kind];
    const categoryId = catKind ? (memory.get(`${catKind}|${normalizeDescription(r.description)}`) ?? fallback[catKind]) : null;
    out.set(r.line, { include: st.status === "new", kind, categoryId, otherAccountId: null });
  }
  return out;
}

/** The category kind and default category when the person changes a row's kind. */
export function withKind(choice: RowChoice, kind: ImportKind, categories: Category[]): RowChoice {
  const need = NEEDS_CATEGORY[kind];
  const keep = need && choice.categoryId && categories.some((c) => c.id === choice.categoryId && c.kind === need);
  return { ...choice, kind, categoryId: need ? (keep ? choice.categoryId : defaultCategory(categories, need)) : null, otherAccountId: need ? null : choice.otherAccountId };
}

// ---------------------------------------------------------------------------
// Writes
// ---------------------------------------------------------------------------

const ENTRY_TYPE: Record<ImportKind, EntryType> = {
  expense: "expense",
  transfer_out: "transfer",
  card_payment_out: "card_payment",
  income: "income",
  transfer_in: "transfer",
  card_purchase: "card_purchase",
  card_refund: "card_refund",
  card_payment_in: "card_payment",
};

function draftFor(kind: ImportKind, accountId: string, amount: number, choice: RowChoice): EntryDraft {
  const lines = [{ categoryId: choice.categoryId ?? "", amount }];
  const other = choice.otherAccountId ?? "";
  switch (kind) {
    case "expense": return { type: "expense", fromAccountId: accountId, lines };
    case "income": return { type: "income", toAccountId: accountId, lines };
    case "transfer_out": return { type: "transfer", fromAccountId: accountId, toAccountId: other, amount };
    case "transfer_in": return { type: "transfer", fromAccountId: other, toAccountId: accountId, amount };
    case "card_payment_out": return { type: "card_payment", fromAccountId: accountId, cardAccountId: other, amount };
    case "card_purchase": return { type: "card_purchase", cardAccountId: accountId, lines };
    case "card_refund": return { type: "card_refund", cardAccountId: accountId, lines };
    case "card_payment_in": return { type: "card_payment", fromAccountId: other, cardAccountId: accountId, amount };
  }
}

export interface ImportInput {
  account: Account;
  fileName: string;
  mapping: ColumnMapping;
  rows: StatementRow[];
  hashes: Map<number, string>;
  statuses: Map<number, RowStatus>;
  choices: Map<number, RowChoice>;
  accounts: Account[];
  categories: Category[];
}

export interface ImportPlan {
  batchId: string;
  /** The import record first, then one entry per row, in file order */
  writes: LocalWrite[];
  count: number;
  /** Ticked rows that are not valid yet, by line, for the person */
  errors: Map<number, string>;
}

export function planImport(input: ImportInput): ImportPlan {
  const { account, rows, hashes, statuses, choices } = input;
  const ctx = validationContext(input.accounts, input.categories);
  const batchId = newId();
  const entries: LocalWrite[] = [];
  const errors = new Map<number, string>();

  for (const r of rows) {
    const choice = choices.get(r.line);
    const st = statuses.get(r.line);
    if (!choice?.include || !st || st.status === "problem" || st.status === "imported" || r.amount == null || !r.date) continue;
    if (!kindsFor(account.kind, r.amount).includes(choice.kind)) {
      errors.set(r.line, "Choose what this row is.");
      continue;
    }
    const need = NEEDS_CATEGORY[choice.kind];
    if (need && !choice.categoryId) {
      errors.set(r.line, "Choose a category.");
      continue;
    }
    if (!need && !choice.otherAccountId) {
      errors.set(r.line, choice.kind === "card_payment_out" ? "Choose the card." : "Choose the other account.");
      continue;
    }
    const postings = buildPostings(draftFor(choice.kind, account.id, Math.abs(r.amount), choice), account.currency);
    const type = ENTRY_TYPE[choice.kind];
    const problems = validateEntry({ type, occurred_on: r.date }, postings, ctx);
    if (problems.length) {
      errors.set(r.line, problems.join(" "));
      continue;
    }
    const id = newId();
    entries.push({
      entity: "journal_entries",
      id,
      op: "upsert",
      data: {
        type,
        occurred_on: r.date,
        description: r.description || null,
        reference: r.reference,
        payee_or_source: null,
        notes: null,
        payment_method: null,
        status: "posted",
        import_batch_id: batchId,
        import_hash: hashes.get(r.line) ?? null,
        postings,
      },
    });
  }

  const batch: LocalWrite = {
    entity: "import_batches",
    id: batchId,
    op: "upsert",
    data: {
      account_id: account.id,
      file_name: input.fileName.slice(0, 200),
      column_mapping: input.mapping,
      row_count: entries.length,
      status: "imported",
    },
  };
  return { batchId, writes: entries.length ? [batch, ...entries] : [], count: entries.length, errors };
}

/** Undo an import: delete its transactions, then mark it undone. */
export function planUndo(batchId: string, entries: Pick<JournalEntry, "id" | "import_batch_id" | "deleted_at">[]): LocalWrite[] {
  const ids = entries.filter((e) => e.import_batch_id === batchId && !e.deleted_at).map((e) => e.id);
  return [
    ...ids.map((id): LocalWrite => ({ entity: "journal_entries", id, op: "delete" })),
    { entity: "import_batches", id: batchId, op: "upsert", data: { status: "undone" } },
  ];
}
