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
import type { Account, AccountKind, Category } from "@/domain/types";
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

export function prepareEntry(input: QuickEntryInput, accounts: Account[], categories: Category[]): Result<{ id: string; write: LocalWrite }> {
  const errors: Record<string, string> = {};
  if (input.amount == null) errors.amount = "Enter an amount, for example 1,250.50.";
  else if (input.amount <= 0) errors.amount = "The amount must be more than zero.";
  else if (input.amount > MAX_AMOUNT) errors.amount = "That amount is too large.";
  if (!isIsoDate(input.date)) errors.date = "Choose a valid date.";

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
  const problems = validateEntry({ type: input.type, occurred_on: input.date }, postings, validationContext(accounts, categories));
  if (problems.length) return { ok: false, errors: { form: problems.join(" ") } };

  const id = newId();
  return {
    ok: true,
    value: {
      id,
      write: {
        entity: "journal_entries",
        id,
        op: "upsert",
        data: {
          type: input.type,
          occurred_on: input.date,
          description: trimmed(input.description, 200),
          notes: trimmed(input.notes, 2000),
          status: "posted",
          postings,
        },
      },
    },
  };
}

// ---------------------------------------------------------------------------
// New account
// ---------------------------------------------------------------------------

export type NewAccountKind = Extract<AccountKind, "bank" | "savings" | "current" | "cash" | "credit_card">;

export interface NewAccountInput {
  kind: NewAccountKind;
  name: string;
  institution?: string;
  last4?: string;
  currency: string;
  openingDate: IsoDate;
  /** What the account holds today, or for a card what is owed. Minor units; null = empty field. */
  openingBalance: number | null;
  /** Credit cards only */
  creditLimit?: number | null;
  statementDay?: number | null;
  dueDay?: number | null;
}

function day(v: number | null | undefined): boolean {
  return v != null && Number.isInteger(v) && v >= 1 && v <= 31;
}

/** An account, its card details if it is a card, and its opening balance entry. */
export function prepareAccount(input: NewAccountInput, equityAccountId: string | null, existing: Account[]): Result<{ id: string; writes: LocalWrite[] }> {
  const errors: Record<string, string> = {};
  const name = input.name.trim();
  if (!name) errors.name = "Give the account a name.";
  else if (name.length > 80) errors.name = "Keep the name under 80 characters.";
  else if (existing.some((a) => !a.deleted_at && a.name.trim().toLowerCase() === name.toLowerCase())) errors.name = "You already have an account with this name.";
  const last4 = (input.last4 ?? "").trim();
  if (last4 && !/^\d{4}$/.test(last4)) errors.last4 = "Enter exactly the last 4 digits, or leave it empty.";
  if (!isIsoDate(input.openingDate)) errors.openingDate = "Choose a valid date.";
  if (input.openingBalance != null && input.openingBalance > MAX_AMOUNT) errors.openingBalance = "That amount is too large.";
  const isCard = input.kind === "credit_card";
  if (isCard) {
    if (input.creditLimit != null && (input.creditLimit < 0 || input.creditLimit > MAX_AMOUNT)) errors.creditLimit = "Enter a valid limit.";
    if (!day(input.statementDay)) errors.statementDay = "Enter the statement day, 1 to 31.";
    if (!day(input.dueDay)) errors.dueDay = "Enter the payment due day, 1 to 31.";
  }
  const opening = input.openingBalance ?? 0;
  if (opening !== 0 && !equityAccountId) {
    errors.form = "Your account is still being set up. Connect to the internet once, then try again.";
  }
  if (Object.keys(errors).length) return { ok: false, errors };

  const id = newId();
  const sortOrder = existing.reduce((m, a) => Math.max(m, a.sort_order ?? 0), 0) + 1;
  const writes: LocalWrite[] = [
    {
      entity: "accounts",
      id,
      op: "upsert",
      data: {
        kind: input.kind,
        name,
        institution_name: trimmed(input.institution, 80),
        number_last4: last4 || null,
        currency: input.currency,
        opening_date: input.openingDate,
        sort_order: sortOrder,
        archived_at: null,
      },
    },
  ];
  if (isCard) {
    writes.push({
      entity: "credit_card_details",
      id,
      op: "upsert",
      data: {
        credit_limit: input.creditLimit ?? 0,
        statement_day: input.statementDay!,
        due_day: input.dueDay!,
        due_days_after_statement: null,
        last4: last4 || null,
      },
    });
  }
  if (opening !== 0) {
    // Owning money is a debit on an asset; owing on a card is a credit.
    const amount = isCard ? -opening : opening;
    const postings = buildPostings({ type: "opening_balance", accountId: id, equityAccountId: equityAccountId!, amount }, input.currency);
    const entryId = newId();
    writes.push({
      entity: "journal_entries",
      id: entryId,
      op: "upsert",
      data: { type: "opening_balance", occurred_on: input.openingDate, description: `Opening balance`, status: "posted", postings },
    });
  }
  return { ok: true, value: { id, writes } };
}
