/**
 * Accounting rules: how each kind of transaction becomes balanced postings,
 * and the checks every entry must pass. These mirror public.validate_entry()
 * in supabase/migrations/20261128000200_ledger_rules.sql, so the app rejects a
 * bad entry instantly, offline, and the server rejects it again if anything slips.
 *
 * Sign convention: debit positive, credit negative; the lines of an entry sum to 0.
 * Only lines that hit an income or expense category count as income or expense.
 */
import { assertMinor, MAX_AMOUNT } from "./money";
import { newId } from "./ids";
import {
  CASH_LIKE_KINDS,
  type AccountKind,
  type CategoryKind,
  type EntryType,
  type PostingInput,
} from "./types";

export interface CategoryLine {
  categoryId: string;
  /** Positive minor units */
  amount: number;
  memo?: string;
}

export type EntryDraft =
  | { type: "expense"; fromAccountId: string; lines: CategoryLine[] }
  | { type: "income"; toAccountId: string; lines: CategoryLine[] }
  | { type: "transfer"; fromAccountId: string; toAccountId: string; amount: number }
  | { type: "card_purchase"; cardAccountId: string; lines: CategoryLine[] }
  | { type: "card_payment"; fromAccountId: string; cardAccountId: string; amount: number }
  | { type: "card_refund"; cardAccountId: string; lines: CategoryLine[] }
  | { type: "loan_borrow"; toAccountId: string; loanAccountId: string; amount: number }
  | {
      type: "loan_repay";
      fromAccountId: string;
      loanAccountId: string;
      principal: number;
      interest?: number;
      interestCategoryId?: string;
    }
  | { type: "loan_give"; fromAccountId: string; loanAccountId: string; amount: number }
  | {
      type: "loan_collect";
      toAccountId: string;
      loanAccountId: string;
      principal: number;
      interest?: number;
      interestCategoryId?: string;
    }
  | { type: "opening_balance"; accountId: string; equityAccountId: string; amount: number }
  | { type: "adjustment"; accountId: string; equityAccountId: string; amount: number };

function positive(amount: number, label = "amount"): number {
  assertMinor(amount, label);
  if (amount <= 0) throw new RangeError(`${label} must be greater than zero`);
  return amount;
}

function acct(accountId: string, amount: number, currency: string): PostingInput {
  return { id: newId(), account_id: accountId, category_id: null, amount, currency };
}

function cat(categoryId: string, amount: number, currency: string, memo?: string): PostingInput {
  return { id: newId(), account_id: null, category_id: categoryId, amount, currency, memo: memo ?? null };
}

function lineTotal(lines: CategoryLine[]): number {
  if (lines.length === 0) throw new RangeError("at least one category line is required");
  return lines.reduce((sum, l) => sum + positive(l.amount, "line amount"), 0);
}

/** Turn what the person entered into balanced postings. */
export function buildPostings(draft: EntryDraft, currency: string): PostingInput[] {
  switch (draft.type) {
    case "expense": {
      const total = lineTotal(draft.lines);
      return [
        acct(draft.fromAccountId, -total, currency),
        ...draft.lines.map((l) => cat(l.categoryId, l.amount, currency, l.memo)),
      ];
    }
    case "income": {
      const total = lineTotal(draft.lines);
      return [
        acct(draft.toAccountId, total, currency),
        ...draft.lines.map((l) => cat(l.categoryId, -l.amount, currency, l.memo)),
      ];
    }
    case "transfer": {
      const x = positive(draft.amount);
      if (draft.fromAccountId === draft.toAccountId) {
        throw new RangeError("transfer needs two different accounts");
      }
      return [acct(draft.fromAccountId, -x, currency), acct(draft.toAccountId, x, currency)];
    }
    case "card_purchase": {
      const total = lineTotal(draft.lines);
      return [
        acct(draft.cardAccountId, -total, currency),
        ...draft.lines.map((l) => cat(l.categoryId, l.amount, currency, l.memo)),
      ];
    }
    case "card_payment": {
      const x = positive(draft.amount);
      return [acct(draft.fromAccountId, -x, currency), acct(draft.cardAccountId, x, currency)];
    }
    case "card_refund": {
      const total = lineTotal(draft.lines);
      return [
        acct(draft.cardAccountId, total, currency),
        ...draft.lines.map((l) => cat(l.categoryId, -l.amount, currency, l.memo)),
      ];
    }
    case "loan_borrow": {
      const x = positive(draft.amount);
      return [acct(draft.toAccountId, x, currency), acct(draft.loanAccountId, -x, currency)];
    }
    case "loan_repay": {
      const p = positive(draft.principal, "principal");
      const i = draft.interest ?? 0;
      assertMinor(i, "interest");
      const lines = [acct(draft.fromAccountId, -(p + i), currency), acct(draft.loanAccountId, p, currency)];
      if (i > 0) {
        if (!draft.interestCategoryId) throw new RangeError("interest needs a category");
        lines.push(cat(draft.interestCategoryId, i, currency));
      }
      return lines;
    }
    case "loan_give": {
      const x = positive(draft.amount);
      return [acct(draft.loanAccountId, x, currency), acct(draft.fromAccountId, -x, currency)];
    }
    case "loan_collect": {
      const p = positive(draft.principal, "principal");
      const i = draft.interest ?? 0;
      assertMinor(i, "interest");
      const lines = [acct(draft.toAccountId, p + i, currency), acct(draft.loanAccountId, -p, currency)];
      if (i > 0) {
        if (!draft.interestCategoryId) throw new RangeError("interest needs a category");
        lines.push(cat(draft.interestCategoryId, -i, currency));
      }
      return lines;
    }
    case "opening_balance":
    case "adjustment": {
      assertMinor(draft.amount);
      if (draft.amount === 0) throw new RangeError("amount must not be zero");
      return [
        acct(draft.accountId, draft.amount, currency),
        acct(draft.equityAccountId, -draft.amount, currency),
      ];
    }
  }
}

// ---------------------------------------------------------------------------
// Validation (mirror of public.validate_entry)
// ---------------------------------------------------------------------------

export interface AccountInfo {
  id: string;
  kind: AccountKind;
  currency: string;
  archived_at: string | null;
  deleted_at: string | null;
}

export interface CategoryInfo {
  id: string;
  kind: CategoryKind;
  archived_at: string | null;
  deleted_at: string | null;
}

export interface ValidationContext {
  accounts: Map<string, AccountInfo>;
  categories: Map<string, CategoryInfo>;
}

/** Returns a list of human-readable problems; an empty list means the entry is valid. */
export function validateEntry(
  entry: { type: EntryType; occurred_on: string },
  postings: PostingInput[],
  ctx: ValidationContext,
): string[] {
  const errors: string[] = [];
  if (!/^\d{4}-\d{2}-\d{2}$/.test(entry.occurred_on)) errors.push("Date is not valid.");
  if (postings.length < 2) errors.push("A transaction needs at least two lines.");

  let total = 0;
  const currencies = new Set<string>();
  for (const p of postings) {
    if ((p.account_id == null) === (p.category_id == null)) {
      errors.push("Each line must point to exactly one account or one category.");
    }
    if (!Number.isSafeInteger(p.amount) || p.amount === 0 || Math.abs(p.amount) > MAX_AMOUNT) {
      errors.push("Each line needs a non-zero amount within range.");
    }
    total += p.amount;
    currencies.add(p.currency);
  }
  if (total !== 0) errors.push("The transaction does not balance.");
  if (currencies.size > 1) errors.push("All lines must use one currency.");
  if (errors.length) return errors;

  const c = {
    acct: 0, cashPos: 0, cashNeg: 0, cardPos: 0, cardNeg: 0,
    lpayPos: 0, lpayNeg: 0, lrecPos: 0, lrecNeg: 0, equity: 0, other: 0,
    expPos: 0, expNeg: 0, incPos: 0, incNeg: 0,
  };
  const seen = new Set<string>();
  const after = (iso: string | null) => iso != null && entry.occurred_on > iso.slice(0, 10);

  for (const p of postings) {
    if (p.account_id) {
      const a = ctx.accounts.get(p.account_id);
      if (!a) { errors.push("An account in this transaction was not found."); continue; }
      if (a.deleted_at || after(a.archived_at)) errors.push(`Account is archived or deleted.`);
      if (a.currency !== p.currency) errors.push("Line currency does not match the account currency.");
      if (seen.has(a.id)) errors.push("The same account is used twice.");
      seen.add(a.id);
      c.acct++;
      const pos = p.amount > 0;
      if (CASH_LIKE_KINDS.includes(a.kind)) c[pos ? "cashPos" : "cashNeg"]++;
      else if (a.kind === "credit_card") c[pos ? "cardPos" : "cardNeg"]++;
      else if (a.kind === "loan_payable") c[pos ? "lpayPos" : "lpayNeg"]++;
      else if (a.kind === "loan_receivable") c[pos ? "lrecPos" : "lrecNeg"]++;
      else if (a.kind === "equity") c.equity++;
      else if (a.kind === "other_liability") c.other++;
    } else if (p.category_id) {
      const k = ctx.categories.get(p.category_id);
      if (!k) { errors.push("A category in this transaction was not found."); continue; }
      if (k.deleted_at || after(k.archived_at)) errors.push("Category is archived or deleted.");
      const pos = p.amount > 0;
      if (k.kind === "expense") c[pos ? "expPos" : "expNeg"]++;
      else c[pos ? "incPos" : "incNeg"]++;
    }
  }
  if (errors.length) return errors;

  const noCats = c.expPos + c.expNeg + c.incPos + c.incNeg === 0;
  const ok = ((): boolean => {
    switch (entry.type) {
      case "expense":
        return c.acct === 1 && c.cashNeg === 1 && c.expPos >= 1 && c.expNeg === 0 && c.incPos + c.incNeg === 0;
      case "income":
        return c.acct === 1 && c.cashPos === 1 && c.incNeg >= 1 && c.incPos === 0 && c.expPos + c.expNeg === 0;
      case "transfer":
        return c.acct === 2 && c.cashPos === 1 && c.cashNeg === 1 && noCats;
      case "card_purchase":
        return c.acct === 1 && c.cardNeg === 1 && c.expPos >= 1 && c.expNeg === 0 && c.incPos + c.incNeg === 0;
      case "card_payment":
        return c.acct === 2 && c.cashNeg === 1 && c.cardPos === 1 && noCats;
      case "card_refund":
        return c.acct === 1 && c.cardPos === 1 && c.expNeg >= 1 && c.expPos === 0 && c.incPos + c.incNeg === 0;
      case "loan_borrow":
        return c.acct === 2 && c.cashPos === 1 && c.lpayNeg === 1 && noCats;
      case "loan_repay":
        return c.acct === 2 && c.cashNeg === 1 && c.lpayPos === 1 && c.expPos <= 1 && c.expNeg === 0 && c.incPos + c.incNeg === 0;
      case "loan_give":
        return c.acct === 2 && c.cashNeg === 1 && c.lrecPos === 1 && noCats;
      case "loan_collect":
        return c.acct === 2 && c.cashPos === 1 && c.lrecNeg === 1 && c.incNeg <= 1 && c.incPos === 0 && c.expPos + c.expNeg === 0;
      case "opening_balance":
      case "adjustment":
        return c.acct === 2 && c.equity === 1 && noCats;
    }
  })();
  if (!ok) errors.push(`These lines do not match the rules for a ${entry.type.replace("_", " ")}.`);
  if (entry.type !== "opening_balance" && entry.type !== "adjustment" && c.equity + c.other > 0) {
    errors.push("This account cannot be used for this kind of transaction.");
  }
  return errors;
}

/** Entry types whose category lines count toward income or expense totals. Others never do. */
export const COUNTS_AS_INCOME_OR_EXPENSE: Readonly<Record<EntryType, boolean>> = {
  expense: true,
  income: true,
  card_purchase: true,
  card_refund: true,
  loan_repay: true, // interest line only
  loan_collect: true, // interest line only
  transfer: false,
  card_payment: false,
  loan_borrow: false,
  loan_give: false,
  opening_balance: false,
  adjustment: false,
};
