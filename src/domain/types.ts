/**
 * Shared domain types. They mirror the Postgres schema in
 * supabase/migrations/20261128000100_core_schema.sql.
 */

export type AccountKind =
  | "bank"
  | "savings"
  | "current"
  | "cash"
  | "credit_card"
  | "loan_payable"
  | "loan_receivable"
  | "other_asset"
  | "other_liability"
  | "equity";

export type AccountClass = "asset" | "liability" | "equity";

export type CategoryKind = "income" | "expense";

export type EntryType =
  | "expense"
  | "income"
  | "transfer"
  | "card_purchase"
  | "card_payment"
  | "card_refund"
  | "loan_borrow"
  | "loan_repay"
  | "loan_give"
  | "loan_collect"
  | "opening_balance"
  | "adjustment";

/** Accounts that hold spendable money: the "cash-like" side of most entries. */
export const CASH_LIKE_KINDS: readonly AccountKind[] = [
  "bank",
  "savings",
  "current",
  "cash",
  "other_asset",
];

export function accountClassOf(kind: AccountKind): AccountClass {
  switch (kind) {
    case "bank":
    case "savings":
    case "current":
    case "cash":
    case "loan_receivable":
    case "other_asset":
      return "asset";
    case "credit_card":
    case "loan_payable":
    case "other_liability":
      return "liability";
    case "equity":
      return "equity";
  }
}

/** Columns every synced row carries. Server-owned except id. */
export interface SyncedRow {
  id: string;
  user_id: string;
  version: number;
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
  change_seq: number;
}

export interface Account extends SyncedRow {
  kind: AccountKind;
  class: AccountClass;
  name: string;
  institution_name: string | null;
  number_last4: string | null;
  currency: string;
  color: string | null;
  icon: string | null;
  notes: string | null;
  opening_date: string;
  is_system: boolean;
  archived_at: string | null;
  sort_order: number;
}

export interface Category extends SyncedRow {
  kind: CategoryKind;
  name: string;
  parent_id: string | null;
  icon: string | null;
  color: string | null;
  is_system: boolean;
  system_key: string | null;
  archived_at: string | null;
  sort_order: number;
}

export interface PostingInput {
  id: string;
  account_id?: string | null;
  category_id?: string | null;
  /** Signed minor units: debit positive, credit negative. */
  amount: number;
  currency: string;
  memo?: string | null;
}

export interface Posting extends PostingInput {
  user_id?: string;
  entry_id: string;
}

export interface JournalEntry extends SyncedRow {
  type: EntryType;
  occurred_on: string;
  occurred_at: string | null;
  description: string | null;
  payee_or_source: string | null;
  reference: string | null;
  notes: string | null;
  payment_method: string | null;
  recurring_rule_id: string | null;
  recurrence_date: string | null;
  import_batch_id: string | null;
  import_hash: string | null;
  status: "posted" | "void";
}

export interface Profile extends SyncedRow {
  display_name: string | null;
  base_currency: string;
  locale: string;
  timezone: string;
  money_format: import("./money").MoneyFormat;
  week_start: number;
  app_lock_enabled: boolean;
  /** Push reminders for bills, card dues and budgets */
  reminders_enabled: boolean;
  /** How many days ahead a bill reminder is sent (0 to 14) */
  reminder_days_before: number;
}

export interface CreditCardDetails extends SyncedRow {
  card_name: string | null;
  network: string | null;
  /** Minor units */
  credit_limit: number;
  statement_day: number;
  due_days_after_statement: number | null;
  due_day: number | null;
  last4: string | null;
}

export type RecurrenceFreq = "daily" | "weekly" | "monthly" | "yearly";

export interface RecurringTemplate {
  type: EntryType;
  description?: string | null;
  payee_or_source?: string | null;
  payment_method?: string | null;
  reference?: string | null;
  postings: PostingInput[];
}

export interface RecurringRule extends SyncedRow {
  description: string | null;
  template: RecurringTemplate;
  freq: RecurrenceFreq;
  interval_count: number;
  by_month_day: number | null;
  start_date: string;
  end_date: string | null;
  mode: "auto" | "remind";
  next_due_on: string | null;
  paused_at: string | null;
}

export interface Budget extends SyncedRow {
  category_id: string;
  /** First day of the month, YYYY-MM-01 */
  month: string;
  /** Minor units */
  amount: number;
  alert_at_pct: number;
}

export interface Attachment extends SyncedRow {
  entry_id: string;
  /** <user id>/<entry id>/<attachment id>.<ext> in the private receipts bucket */
  storage_path: string;
  mime_type: string;
  size_bytes: number;
  sha256: string | null;
}
