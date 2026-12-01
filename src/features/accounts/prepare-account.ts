/**
 * Validated writes for accounts and cards: create, edit, archive and balance
 * correction. Pure functions, unit tested; screens only call write() on the result.
 */
import type { LocalWrite } from "@/data/local/mutations";
import { hasTransactions, openingEntry } from "@/domain/accounts";
import { newId } from "@/domain/ids";
import { MAX_AMOUNT } from "@/domain/money";
import { isIsoDate, type IsoDate } from "@/domain/periods";
import { buildPostings, validateEntry } from "@/domain/posting-rules";
import { accountClassOf, type Account, type AccountKind, type CreditCardDetails, type JournalEntry, type Posting } from "@/domain/types";
import { validationContext, type Result } from "@/features/quick-add/prepare";

export type EditableKind = Extract<AccountKind, "bank" | "savings" | "current" | "cash" | "other_asset" | "credit_card">;
export const EDITABLE_KINDS: EditableKind[] = ["bank", "savings", "current", "cash", "other_asset", "credit_card"];
export const NETWORKS = ["visa", "mastercard", "unionpay", "paypak", "amex", "other"] as const;

export interface AccountInput {
  kind: EditableKind;
  name: string;
  institution?: string;
  last4?: string;
  currency: string;
  openingDate: IsoDate;
  /** Held at the opening date; for a card, what was owed. Minor units, null = empty. */
  openingBalance: number | null;
  color?: string | null;
  icon?: string | null;
  notes?: string;
  /** Credit cards only */
  cardName?: string;
  network?: string | null;
  creditLimit?: number | null;
  statementDay?: number | null;
  dueDay?: number | null;
}

export interface LedgerSlice {
  accounts: Account[];
  entries: JournalEntry[];
  postings: Posting[];
  equityAccountId: string | null;
}

function trimmed(value: string | undefined | null, max: number): string | null {
  const v = (value ?? "").trim();
  return v ? v.slice(0, max) : null;
}

function isDay(v: number | null | undefined): v is number {
  return v != null && Number.isInteger(v) && v >= 1 && v <= 31;
}

function validate(input: AccountInput, existing: Account | null, ledger: LedgerSlice): Record<string, string> {
  const errors: Record<string, string> = {};
  const name = input.name.trim();
  if (!name) errors.name = "Give the account a name.";
  else if (name.length > 80) errors.name = "Keep the name under 80 characters.";
  else if (ledger.accounts.some((a) => a.id !== existing?.id && !a.deleted_at && a.name.trim().toLowerCase() === name.toLowerCase())) {
    errors.name = "You already have an account with this name.";
  }
  const last4 = (input.last4 ?? "").trim();
  if (last4 && !/^\d{4}$/.test(last4)) errors.last4 = "Enter exactly the last 4 digits, or leave it empty.";
  if (!isIsoDate(input.openingDate)) errors.openingDate = "Choose a valid date.";
  if (input.openingBalance != null && Math.abs(input.openingBalance) > MAX_AMOUNT) errors.openingBalance = "That amount is too large.";
  if (input.color && !/^#[0-9a-fA-F]{6}$/.test(input.color)) errors.color = "Choose a colour.";
  if ((input.notes ?? "").length > 1000) errors.notes = "Keep notes under 1,000 characters.";
  if (input.kind === "credit_card") {
    if (input.creditLimit != null && (input.creditLimit < 0 || input.creditLimit > MAX_AMOUNT)) errors.creditLimit = "Enter a valid limit.";
    if (!isDay(input.statementDay)) errors.statementDay = "Enter the statement day, 1 to 31.";
    if (!isDay(input.dueDay)) errors.dueDay = "Enter the payment due day, 1 to 31.";
    if (input.network && !(NETWORKS as readonly string[]).includes(input.network)) errors.network = "Choose a card type.";
  }
  if (existing) {
    const inUse = hasTransactions(existing.id, ledger.entries, ledger.postings);
    if (existing.kind !== input.kind) {
      if (inUse) errors.kind = "The type cannot change once the account has transactions.";
      else if ((existing.kind === "credit_card") !== (input.kind === "credit_card")) errors.kind = "A card cannot become a bank account, or the other way round.";
    }
    if (existing.currency !== input.currency && inUse) errors.currency = "The currency cannot change once the account has transactions.";
  }
  if ((input.openingBalance ?? 0) !== 0 && !ledger.equityAccountId) {
    errors.form = "Your account is still being set up. Connect to the internet once, then try again.";
  }
  return errors;
}

/** Only the fields that differ from the saved row, so an edit never overwrites another device's change to other fields. */
function changedFields(next: Record<string, unknown>, current: Record<string, unknown> | null): Record<string, unknown> {
  if (!current) return next;
  return Object.fromEntries(Object.entries(next).filter(([k, v]) => (current[k] ?? null) !== (v ?? null)));
}

/**
 * Create (existing = null) or edit an account. Returns the writes in the order
 * they must reach the server: account, card details, opening balance entry.
 */
export function prepareAccountSave(
  input: AccountInput,
  existing: (Account & { card?: CreditCardDetails | null }) | null,
  ledger: LedgerSlice,
): Result<{ id: string; writes: LocalWrite[] }> {
  const errors = validate(input, existing, ledger);
  if (Object.keys(errors).length) return { ok: false, errors };

  const id = existing?.id ?? newId();
  const isCard = input.kind === "credit_card";
  const last4 = (input.last4 ?? "").trim() || null;
  const writes: LocalWrite[] = [];

  const accountFields: Record<string, unknown> = {
    kind: input.kind,
    name: input.name.trim(),
    institution_name: trimmed(input.institution, 80),
    number_last4: last4,
    currency: input.currency,
    opening_date: input.openingDate,
    color: input.color || null,
    icon: input.icon || null,
    notes: trimmed(input.notes, 1000),
  };
  if (!existing) {
    accountFields.sort_order = ledger.accounts.reduce((m, a) => Math.max(m, a.sort_order ?? 0), 0) + 1;
    accountFields.archived_at = null;
  }
  const accountData = changedFields(accountFields, existing as unknown as Record<string, unknown>);
  if (Object.keys(accountData).length) writes.push({ entity: "accounts", id, op: "upsert", data: accountData });

  if (isCard) {
    const cardFields = {
      card_name: trimmed(input.cardName, 80),
      network: input.network || null,
      credit_limit: input.creditLimit ?? 0,
      statement_day: input.statementDay!,
      due_day: input.dueDay!,
      due_days_after_statement: null,
      last4,
    };
    const cardData = changedFields(cardFields, (existing?.card ?? null) as unknown as Record<string, unknown> | null);
    if (Object.keys(cardData).length) writes.push({ entity: "credit_card_details", id, op: "upsert", data: existing?.card ? cardData : cardFields });
  }

  // Opening balance: an entry against opening balance equity, never income.
  const wanted = input.openingBalance ?? 0;
  const signed = accountClassOf(input.kind) === "liability" ? -wanted : wanted;
  const current = existing ? openingEntry(existing.id, ledger.entries, ledger.postings) : null;
  if (current && signed === 0) {
    writes.push({ entity: "journal_entries", id: current.entry.id, op: "delete" });
  } else if (signed !== 0 && (!current || current.amount !== signed || current.entry.occurred_on !== input.openingDate)) {
    const postings = buildPostings({ type: "opening_balance", accountId: id, equityAccountId: ledger.equityAccountId!, amount: signed }, input.currency);
    writes.push({
      entity: "journal_entries",
      id: current?.entry.id ?? newId(),
      op: "upsert",
      data: { type: "opening_balance", occurred_on: input.openingDate, description: "Opening balance", status: "posted", postings },
    });
  }
  return { ok: true, value: { id, writes } };
}

/** Archive keeps the account and its history; it just stops new entries after today. */
export function prepareArchive(account: Account, archived: boolean, today: IsoDate): LocalWrite {
  return { entity: "accounts", id: account.id, op: "upsert", data: { archived_at: archived ? archiveStamp(today) : null } };
}

/**
 * The archive time as the database compares it: entries dated after
 * archived_at::date are refused. That date must be the person's own today, not
 * the UTC date (in Pakistan, UTC is still yesterday until 5 AM), so the stamp is
 * midday UTC of the local day, which is that same day in every time zone the
 * app supports (UTC-12 to UTC+12).
 */
export function archiveStamp(today: IsoDate): string {
  return `${today}T12:00:00.000Z`;
}

/**
 * Correct a balance to what the bank or wallet really shows: books the difference
 * as an adjustment against opening balance equity. It is not income or spending.
 */
export function prepareAdjustment(
  account: Account,
  currentBalance: number,
  actualBalance: number | null,
  date: IsoDate,
  ledger: LedgerSlice,
  note?: string,
): Result<{ id: string; write: LocalWrite; difference: number }> {
  if (actualBalance == null) return { ok: false, errors: { amount: "Enter the balance the account really shows." } };
  if (!isIsoDate(date)) return { ok: false, errors: { date: "Choose a valid date." } };
  if (!ledger.equityAccountId) return { ok: false, errors: { form: "Your account is still being set up. Connect to the internet once, then try again." } };
  const difference = actualBalance - currentBalance;
  if (difference === 0) return { ok: false, errors: { amount: "That is already the balance." } };
  const liability = accountClassOf(account.kind) === "liability";
  const postings = buildPostings({ type: "adjustment", accountId: account.id, equityAccountId: ledger.equityAccountId, amount: liability ? -difference : difference }, account.currency);
  const problems = validateEntry({ type: "adjustment", occurred_on: date }, postings, validationContext(ledger.accounts, []));
  if (problems.length) return { ok: false, errors: { form: problems.join(" ") } };
  const id = newId();
  return {
    ok: true,
    value: {
      id,
      difference,
      write: { entity: "journal_entries", id, op: "upsert", data: { type: "adjustment", occurred_on: date, description: "Balance correction", notes: trimmed(note, 2000), status: "posted", postings } },
    },
  };
}
