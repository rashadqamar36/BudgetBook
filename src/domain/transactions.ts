/**
 * Transaction history: reading an entry back into form fields (for edit and
 * duplicate), searching and filtering the full list, and the totals of what is
 * shown. Pure functions over the ledger, unit tested.
 */
import type { IsoDate } from "./periods";
import { ENTRY_LABELS, isLiveEntry, summarizeEntry, type EntrySummary } from "./reports";
import type { Account, Category, EntryType, JournalEntry, Posting } from "./types";

/** Entry types the forms can create and edit. */
export type FormEntryType = "expense" | "income" | "transfer" | "card_purchase" | "card_payment";
export const FORM_ENTRY_TYPES: readonly FormEntryType[] = ["expense", "income", "transfer", "card_purchase", "card_payment"];

export function isFormEntryType(type: EntryType): type is FormEntryType {
  return (FORM_ENTRY_TYPES as readonly string[]).includes(type);
}

/** How an expense was paid. Stored as the key; shown as the label. */
export const PAYMENT_METHODS = {
  cash: "Cash",
  debit_card: "Debit card",
  bank_transfer: "Bank transfer",
  mobile_wallet: "Mobile wallet",
  online: "Online payment",
  cheque: "Cheque",
  other: "Other",
} as const;
export type PaymentMethod = keyof typeof PAYMENT_METHODS;

export function isPaymentMethod(v: string | null | undefined): v is PaymentMethod {
  return !!v && Object.prototype.hasOwnProperty.call(PAYMENT_METHODS, v);
}

/** A sensible default for the account money is paid from; the person can change it. */
export function suggestedPaymentMethod(kind: Account["kind"] | undefined): PaymentMethod | "" {
  if (kind === "cash") return "cash";
  if (kind === "other_asset") return "mobile_wallet";
  return "";
}

/** The fields of a form-created entry, read back from its postings. */
export interface EntryFields {
  type: FormEntryType;
  /** Positive minor units */
  amount: number;
  fromAccountId?: string;
  toAccountId?: string;
  cardAccountId?: string;
  categoryId?: string;
}

/**
 * The reverse of buildPostings for the five Quick Add types. Returns null for any
 * other shape (loans, corrections, split entries), which are shown but not edited here.
 */
export function readEntry(entry: Pick<JournalEntry, "type">, postings: Posting[]): EntryFields | null {
  if (!isFormEntryType(entry.type)) return null;
  const acct = postings.filter((p) => p.account_id);
  const cats = postings.filter((p) => p.category_id);
  const out = acct.filter((p) => p.amount < 0);
  const inn = acct.filter((p) => p.amount > 0);
  switch (entry.type) {
    case "expense":
      if (acct.length !== 1 || out.length !== 1 || cats.length !== 1 || cats[0].amount <= 0) return null;
      return { type: "expense", amount: cats[0].amount, fromAccountId: out[0].account_id!, categoryId: cats[0].category_id! };
    case "income":
      if (acct.length !== 1 || inn.length !== 1 || cats.length !== 1 || cats[0].amount >= 0) return null;
      return { type: "income", amount: inn[0].amount, toAccountId: inn[0].account_id!, categoryId: cats[0].category_id! };
    case "card_purchase":
      if (acct.length !== 1 || out.length !== 1 || cats.length !== 1 || cats[0].amount <= 0) return null;
      return { type: "card_purchase", amount: cats[0].amount, cardAccountId: out[0].account_id!, categoryId: cats[0].category_id! };
    case "transfer":
      if (cats.length || out.length !== 1 || inn.length !== 1) return null;
      return { type: "transfer", amount: inn[0].amount, fromAccountId: out[0].account_id!, toAccountId: inn[0].account_id! };
    case "card_payment":
      if (cats.length || out.length !== 1 || inn.length !== 1) return null;
      return { type: "card_payment", amount: inn[0].amount, fromAccountId: out[0].account_id!, cardAccountId: inn[0].account_id! };
  }
}

/** Same lines, ignoring posting ids and order: has the money side of an entry changed? */
export function samePostings(a: Pick<Posting, "account_id" | "category_id" | "amount" | "currency">[], b: Pick<Posting, "account_id" | "category_id" | "amount" | "currency">[]): boolean {
  const key = (p: Pick<Posting, "account_id" | "category_id" | "amount" | "currency">) => `${p.account_id ?? ""}|${p.category_id ?? ""}|${p.amount}|${p.currency}`;
  const ka = a.map(key).sort();
  const kb = b.map(key).sort();
  return ka.length === kb.length && ka.every((k, i) => k === kb[i]);
}

// ---------------------------------------------------------------------------
// History, search and filters
// ---------------------------------------------------------------------------

/** Filter chips for the kind of transaction. */
export const TYPE_GROUPS = {
  income: { label: "Income", types: ["income", "card_refund"] },
  spending: { label: "Spending", types: ["expense", "card_purchase"] },
  transfer: { label: "Transfers", types: ["transfer"] },
  card_payment: { label: "Card payments", types: ["card_payment"] },
  loan: { label: "Loans", types: ["loan_borrow", "loan_repay", "loan_give", "loan_collect"] },
  correction: { label: "Opening and corrections", types: ["opening_balance", "adjustment"] },
} as const satisfies Record<string, { label: string; types: readonly EntryType[] }>;
export type TypeGroup = keyof typeof TYPE_GROUPS;

export interface TransactionRow {
  summary: EntrySummary;
  entry: JournalEntry;
  accountIds: string[];
  categoryIds: string[];
  /** Lower-case text the search box matches against */
  text: string;
  /** Plain amount strings ("12500", "12500.5") the search box matches numbers against */
  amounts: string[];
}

export interface TransactionFilter {
  query?: string;
  from?: IsoDate | null;
  to?: IsoDate | null;
  group?: TypeGroup | null;
  accountId?: string | null;
  /** Includes its subcategories */
  categoryId?: string | null;
}

function amountStrings(minor: number, decimals: number): string[] {
  const major = minor / 10 ** decimals;
  const fixed = major.toFixed(decimals);
  const out = new Set([fixed, String(major)]);
  if (decimals > 0 && fixed.endsWith("0".repeat(decimals))) out.add(fixed.slice(0, -(decimals + 1)));
  return [...out];
}

/** Every live entry as a searchable row, newest first. */
export function transactionRows(
  entries: (JournalEntry & { _pending?: 0 | 1 })[],
  postings: Posting[],
  accounts: Map<string, Pick<Account, "name" | "is_system" | "institution_name">>,
  categories: Map<string, Pick<Category, "name" | "parent_id">>,
  decimals = 2,
  paymentLabel: (key: string) => string = (k) => (isPaymentMethod(k) ? PAYMENT_METHODS[k] : k),
): TransactionRow[] {
  const byEntry = new Map<string, Posting[]>();
  for (const p of postings) {
    const list = byEntry.get(p.entry_id);
    if (list) list.push(p);
    else byEntry.set(p.entry_id, [p]);
  }
  return entries
    .filter(isLiveEntry)
    .sort((a, b) => (a.occurred_on === b.occurred_on ? (b.created_at ?? "").localeCompare(a.created_at ?? "") || b.id.localeCompare(a.id) : b.occurred_on.localeCompare(a.occurred_on)))
    .map((entry) => {
      const lines = byEntry.get(entry.id) ?? [];
      const summary = summarizeEntry(entry, lines, accounts, categories);
      const accountIds = [...new Set(lines.filter((p) => p.account_id && !accounts.get(p.account_id)?.is_system).map((p) => p.account_id!))];
      const categoryIds = [...new Set(lines.filter((p) => p.category_id).map((p) => p.category_id!))];
      const words = [
        entry.description,
        entry.payee_or_source,
        entry.reference,
        entry.notes,
        entry.payment_method ? paymentLabel(entry.payment_method) : null,
        ENTRY_LABELS[entry.type],
        ...accountIds.flatMap((id) => [accounts.get(id)?.name, accounts.get(id)?.institution_name]),
        ...categoryIds.flatMap((id) => {
          const c = categories.get(id);
          return [c?.name, c?.parent_id ? categories.get(c.parent_id)?.name : null];
        }),
      ];
      return {
        summary,
        entry,
        accountIds,
        categoryIds,
        text: words.filter(Boolean).join(" \u0001 ").toLowerCase(),
        amounts: amountStrings(summary.amount, decimals),
      };
    });
}

/** Ids of a category and every category under it. */
export function categoryFamily(categoryId: string, categories: Pick<Category, "id" | "parent_id">[]): Set<string> {
  const out = new Set([categoryId]);
  let grew = true;
  while (grew) {
    grew = false;
    for (const c of categories) {
      if (c.parent_id && out.has(c.parent_id) && !out.has(c.id)) {
        out.add(c.id);
        grew = true;
      }
    }
  }
  return out;
}

/** Split the search box into words; numbers lose their thousands separators. */
export function searchTerms(query: string | undefined): { words: string[]; numbers: string[] } {
  const words: string[] = [];
  const numbers: string[] = [];
  for (const raw of (query ?? "").trim().toLowerCase().split(/\s+/).filter(Boolean)) {
    const n = raw.replace(/^rs\.?/, "");
    if (/^\d[\d,]*(\.\d+)?$/.test(n)) numbers.push(n.replace(/,/g, ""));
    else words.push(raw);
  }
  return { words, numbers };
}

export function filterTransactions(rows: TransactionRow[], filter: TransactionFilter, categories: Pick<Category, "id" | "parent_id">[] = []): TransactionRow[] {
  const { words, numbers } = searchTerms(filter.query);
  const types = filter.group ? new Set<EntryType>(TYPE_GROUPS[filter.group].types) : null;
  const family = filter.categoryId ? categoryFamily(filter.categoryId, categories) : null;
  // words match from the start of a word: "rent" finds Rent, not Meezan Current
  const atWordStart = (t: string) => new RegExp(`(^|[^\\p{L}\\p{N}])${t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`, "u");
  const wordRes = words.map(atWordStart);
  const numberRes = numbers.map(atWordStart);
  return rows.filter((r) => {
    if (filter.from && r.entry.occurred_on < filter.from) return false;
    if (filter.to && r.entry.occurred_on > filter.to) return false;
    if (types && !types.has(r.entry.type)) return false;
    if (filter.accountId && !r.accountIds.includes(filter.accountId)) return false;
    if (family && !r.categoryIds.some((id) => family.has(id))) return false;
    // a number matches the start of the amount, or a number in the text such as a reference
    if (!wordRes.every((re) => re.test(r.text))) return false;
    if (!numbers.every((n, i) => r.amounts.some((a) => a.startsWith(n)) || numberRes[i].test(r.text))) return false;
    return true;
  });
}

export interface ShownTotals {
  count: number;
  /** Income and refunds in the base currency */
  moneyIn: number;
  /** Spending (expenses and card purchases) in the base currency */
  moneyOut: number;
}

/**
 * Totals of the rows shown. Only category lines count, so transfers, card payments,
 * loans and corrections never add to money in or out.
 */
export function shownTotals(rows: TransactionRow[], currency: string): ShownTotals {
  let moneyIn = 0;
  let moneyOut = 0;
  for (const { summary } of rows) {
    if (summary.currency !== currency) continue;
    if (summary.direction === "in") moneyIn += summary.amount;
    else if (summary.direction === "out") moneyOut += summary.amount;
  }
  return { count: rows.length, moneyIn, moneyOut };
}
