/**
 * Turns what the person typed in Quick Add into validated local writes. Pure
 * functions, so every rule here is unit tested; nothing is saved unless the
 * entry passes the same checks the database runs.
 */
import type { LocalWrite } from "@/data/local/mutations";
import { newId } from "@/domain/ids";
import { MAX_AMOUNT } from "@/domain/money";
import { isIsoDate, type IsoDate } from "@/domain/periods";
import { buildPostings, validateEntry, type EntryDraft, type ValidationContext } from "@/domain/posting-rules";
import { isPaymentMethod, samePostings } from "@/domain/transactions";
import type { Account, Category, JournalEntry, Posting } from "@/domain/types";
import type { QuickAddType } from "./store";

export type Result<T> = { ok: true; value: T } | { ok: false; errors: Record<string, string> };

export interface QuickEntryInput {
  type: QuickAddType;
  /** Minor units, or null when the field is empty or not a number */
  amount: number | null;
  date: IsoDate;
  fromAccountId?: string;
  toAccountId?: string;
  cardAccountId?: string;
  categoryId?: string;
  description?: string;
  notes?: string;
  /** Income: who paid. Stored as payee_or_source. */
  source?: string;
  /** Transfers and payments: a bank or receipt reference */
  reference?: string;
  /** Expenses: how it was paid (a PAYMENT_METHODS key) */
  paymentMethod?: string;
}

/** The saved entry being edited, so only what changed is sent. */
export interface ExistingEntry {
  entry: JournalEntry;
  postings: Posting[];
}

export function validationContext(accounts: Account[], categories: Category[]): ValidationContext {
  return {
    accounts: new Map(accounts.map((a) => [a.id, { id: a.id, kind: a.kind, currency: a.currency, archived_at: a.archived_at, deleted_at: a.deleted_at }])),
    categories: new Map(categories.map((c) => [c.id, { id: c.id, kind: c.kind, archived_at: c.archived_at, deleted_at: c.deleted_at }])),
  };
}

function trimmed(value: string | undefined, max: number): string | null {
  const v = (value ?? "").trim();
  return v ? v.slice(0, max) : null;
}

/** Which account the money comes from or goes to, for the entry's currency. */
function primaryAccount(input: QuickEntryInput): string | undefined {
  switch (input.type) {
    case "expense":
    case "transfer":
    case "card_payment":
      return input.fromAccountId;
    case "income":
      return input.toAccountId;
    case "card_purchase":
      return input.cardAccountId;
  }
}

/**
 * Validate a new entry (existing = undefined) or an edit. For an edit the write
 * carries only the fields that changed, and the postings only if the money moved,
 * so an edit never overwrites another device's change to other fields. The write
 * is null when nothing changed.
 */
export function prepareEntry(
  input: QuickEntryInput,
  accounts: Account[],
  categories: Category[],
  existing?: ExistingEntry,
): Result<{ id: string; write: LocalWrite | null }> {
  const errors: Record<string, string> = {};
  if (input.amount == null) errors.amount = "Enter an amount, for example 1,250.50.";
  else if (input.amount <= 0) errors.amount = "The amount must be more than zero.";
  else if (input.amount > MAX_AMOUNT) errors.amount = "That amount is too large.";
  if (!isIsoDate(input.date)) errors.date = "Choose a valid date.";
  if (input.paymentMethod && !isPaymentMethod(input.paymentMethod)) errors.paymentMethod = "Choose how you paid.";
  if ((input.source ?? "").trim().length > 120) errors.source = "Keep this under 120 characters.";
  if ((input.reference ?? "").trim().length > 120) errors.reference = "Keep the reference under 120 characters.";

  const need = (field: keyof QuickEntryInput, message: string) => {
    if (!input[field]) errors[field] = message;
  };
  switch (input.type) {
    case "expense":
      need("fromAccountId", "Choose the account you paid from.");
      need("categoryId", "Choose a category.");
      break;
    case "income":
      need("toAccountId", "Choose the account the money went into.");
      need("categoryId", "Choose a category.");
      break;
    case "transfer":
      need("fromAccountId", "Choose the account to move money from.");
      need("toAccountId", "Choose the account to move money to.");
      if (input.fromAccountId && input.fromAccountId === input.toAccountId) errors.toAccountId = "Choose two different accounts.";
      break;
    case "card_purchase":
      need("cardAccountId", "Choose the card.");
      need("categoryId", "Choose a category.");
      break;
    case "card_payment":
      need("fromAccountId", "Choose the account you paid from.");
      need("cardAccountId", "Choose the card you paid.");
      break;
  }
  if (Object.keys(errors).length) return { ok: false, errors };

  const amount = input.amount!;
  const lines = [{ categoryId: input.categoryId!, amount }];
  const draft: EntryDraft = (() => {
    switch (input.type) {
      case "expense":
        return { type: "expense", fromAccountId: input.fromAccountId!, lines };
      case "income":
        return { type: "income", toAccountId: input.toAccountId!, lines };
      case "transfer":
        return { type: "transfer", fromAccountId: input.fromAccountId!, toAccountId: input.toAccountId!, amount };
      case "card_purchase":
        return { type: "card_purchase", cardAccountId: input.cardAccountId!, lines };
      case "card_payment":
        return { type: "card_payment", fromAccountId: input.fromAccountId!, cardAccountId: input.cardAccountId!, amount };
    }
  })();

  const currency = accounts.find((a) => a.id === primaryAccount(input))?.currency ?? "PKR";
  let postings;
  try {
    postings = buildPostings(draft, currency);
  } catch (e) {
    return { ok: false, errors: { form: e instanceof Error ? e.message : "This transaction is not valid." } };
  }
  // An edit may keep an account or category that was archived after the entry's date.
  const problems = validateEntry({ type: input.type, occurred_on: input.date }, postings, validationContext(accounts, categories));
  if (problems.length) return { ok: false, errors: { form: problems.join(" ") } };

  const fields: Record<string, unknown> = {
    type: input.type,
    occurred_on: input.date,
    description: trimmed(input.description, 200),
    notes: trimmed(input.notes, 2000),
    payee_or_source: input.type === "income" ? trimmed(input.source, 120) : null,
    reference: input.type === "transfer" || input.type === "card_payment" ? trimmed(input.reference, 120) : null,
    payment_method: input.type === "expense" && input.paymentMethod ? input.paymentMethod : null,
    status: "posted",
  };

  if (!existing) {
    const id = newId();
    return { ok: true, value: { id, write: { entity: "journal_entries", id, op: "upsert", data: { ...fields, postings } } } };
  }

  const id = existing.entry.id;
  const current = existing.entry as unknown as Record<string, unknown>;
  const data: Record<string, unknown> = Object.fromEntries(Object.entries(fields).filter(([k, v]) => (current[k] ?? null) !== (v ?? null)));
  if (!samePostings(existing.postings, postings)) data.postings = postings;
  return { ok: true, value: { id, write: Object.keys(data).length ? { entity: "journal_entries", id, op: "upsert", data } : null } };
}
