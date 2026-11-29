import { describe, expect, it } from "vitest";
import { recurrenceEntryId, recurrencePostingId } from "@/domain/ids";
import { buildPostings, type EntryDraft } from "@/domain/posting-rules";
import { accountBalances, balanceSheet, livePostings, periodTotals, type Ledger } from "@/domain/reports";
import { accountClassOf, type Account, type AccountKind, type Category, type JournalEntry, type Posting } from "@/domain/types";
import { BackupError, makeBackup, openBackup, parseBackup, planRestore, sealBackup, type BackupFile, type RestoreTarget } from "../backup";

const base = { user_id: "old-user", version: 3, created_at: "2026-01-01T00:00:00Z", updated_at: "2026-01-01T00:00:00Z", deleted_at: null, change_seq: 9 };
const account = (id: string, kind: AccountKind, extra: Partial<Account> = {}): Account => ({
  ...base, id, kind, class: accountClassOf(kind), name: `Acct ${id}`, institution_name: null, number_last4: "1234", currency: "PKR",
  color: null, icon: null, notes: null, opening_date: "2026-01-01", is_system: kind === "equity", archived_at: null, sort_order: 0, ...extra,
});
const category = (id: string, kind: "income" | "expense", name = id, parent: string | null = null, extra: Partial<Category> = {}): Category => ({
  ...base, id, kind, name, parent_id: parent, icon: null, color: null, is_system: false, system_key: null, archived_at: null, sort_order: 0, ...extra,
});

const accounts = [account("bank", "bank"), account("card", "credit_card"), account("loan", "loan_payable"), account("eq", "equity"), account("gone", "cash", { deleted_at: "2026-02-01T00:00:00Z" })];
const categories = [
  category("salary", "income", "Salary"), category("food", "expense", "Food"), category("eating", "expense", "Eating out", "food"),
  category("pets", "expense", "Pets"), category("interest", "expense", "Loan Interest", null, { is_system: true, system_key: "loan_interest" }),
];
const RULE = "rule-1";

const entries: JournalEntry[] = [];
const postings: Posting[] = [];
let n = 0;
function add(date: string, draft: EntryDraft, extra: Partial<JournalEntry> = {}) {
  const id = `e${++n}`;
  entries.push({
    ...base, id, type: draft.type, occurred_on: date, occurred_at: null, description: `#${n}`, payee_or_source: null, reference: null, notes: null,
    payment_method: null, recurring_rule_id: null, recurrence_date: null, import_batch_id: null, import_hash: null, status: "posted", ...extra,
  });
  for (const p of buildPostings(draft, "PKR")) postings.push({ ...p, entry_id: id });
}
add("2026-01-01", { type: "opening_balance", accountId: "bank", equityAccountId: "eq", amount: 80_000_00 });
add("2026-01-05", { type: "income", toAccountId: "bank", lines: [{ categoryId: "salary", amount: 150_000_00 }] }, { recurring_rule_id: RULE, recurrence_date: "2026-01-05" });
add("2026-01-06", { type: "card_purchase", cardAccountId: "card", lines: [{ categoryId: "eating", amount: 4_500_50 }, { categoryId: "pets", amount: 2_000_00 }] });
add("2026-01-07", { type: "card_payment", fromAccountId: "bank", cardAccountId: "card", amount: 3_000_00 });
add("2026-01-08", { type: "loan_borrow", toAccountId: "bank", loanAccountId: "loan", amount: 50_000_00 });
add("2026-01-09", { type: "loan_repay", fromAccountId: "bank", loanAccountId: "loan", principal: 5_000_00, interest: 750_00, interestCategoryId: "interest" });
add("2026-01-10", { type: "expense", fromAccountId: "bank", lines: [{ categoryId: "food", amount: 99_00 }] }, { status: "void" });
add("2026-01-11", { type: "expense", fromAccountId: "bank", lines: [{ categoryId: "food", amount: 12_00 }] }, { deleted_at: "2026-01-12T00:00:00Z" });

const source = {
  profile: { display_name: "Ayesha", base_currency: "PKR", timezone: "Asia/Karachi", week_start: 1, app_lock_enabled: true },
  accounts,
  credit_card_details: [{ ...base, id: "card", card_name: "HBL Visa", network: "visa", credit_limit: 200_000_00, statement_day: 20, due_days_after_statement: 15, due_day: null, last4: "4321" }],
  loan_details: [{ ...base, id: "loan", counterparty: "Uncle", principal: 50_000_00 }],
  categories,
  recurring_rules: [{ ...base, id: RULE, description: "Salary", freq: "monthly", interval_count: 1, by_month_day: 5, start_date: "2026-01-05", end_date: null, mode: "auto", next_due_on: "2026-02-05", paused_at: null,
    template: { type: "income", postings: [{ id: "t1", account_id: "bank", amount: 150_000_00, currency: "PKR" }, { id: "t2", category_id: "salary", amount: -150_000_00, currency: "PKR" }] } }],
  budgets: [{ ...base, id: "b1", category_id: "food", month: "2026-01-01", amount: 20_000_00, alert_at_pct: 80 }],
  journal_entries: entries,
  postings,
  attachments: [{ ...base, id: "att", entry_id: "e3" }],
};

// The new, empty account: its own equity account and built-in categories, with other ids
const target: RestoreTarget = {
  userId: "new-user",
  accounts: [{ id: "new-eq", kind: "equity", is_system: true, deleted_at: null }],
  categories: [
    { id: "n-salary", kind: "income", name: "Salary", parent_id: null, system_key: null, deleted_at: null },
    { id: "n-food", kind: "expense", name: "Food", parent_id: null, system_key: null, deleted_at: null },
    { id: "n-interest", kind: "expense", name: "Loan Interest", parent_id: null, system_key: "loan_interest", deleted_at: null },
  ],
  entryCount: 0,
};

/** Apply restore writes the way the server would, to a fresh ledger. */
function applyWrites(plan: ReturnType<typeof planRestore>): Ledger {
  const rows = new Map<string, Map<string, Record<string, unknown>>>();
  const newPostings: Posting[] = [];
  for (const w of plan.writes) {
    const table = rows.get(w.entity) ?? new Map();
    rows.set(w.entity, table);
    const { postings: lines, ...data } = (w.data ?? {}) as { postings?: Posting[] } & Record<string, unknown>;
    table.set(w.id, { ...base, ...(table.get(w.id) ?? {}), ...data, id: w.id, deleted_at: null, is_system: false });
    if (lines) newPostings.push(...lines.map((p) => ({ ...p, entry_id: w.id })));
  }
  const newAccounts = [...(rows.get("accounts")?.values() ?? [])].map((a) => ({ ...a, class: accountClassOf(a.kind as AccountKind) })) as unknown as Account[];
  newAccounts.push(account("new-eq", "equity"));
  return {
    accounts: newAccounts,
    categories: [...target.categories.map((c) => category(c.id, c.kind, c.name, c.parent_id)), ...([...(rows.get("categories")?.values() ?? [])] as unknown as Category[])],
    entries: [...(rows.get("journal_entries")?.values() ?? [])] as unknown as JournalEntry[],
    postings: newPostings,
  };
}

describe("backup", () => {
  const file = makeBackup(source, "2026-11-29T10:00:00Z");

  it("has everything live and nothing the server owns", () => {
    expect(file.accounts.map((a) => a.id)).toEqual(["bank", "card", "loan", "eq"]); // the deleted one is left out
    expect(file.journal_entries).toHaveLength(7); // deleted entry left out, void kept
    expect(file.receipts_left_out).toBe(1);
    expect(file.profile).toEqual({ display_name: "Ayesha", base_currency: "PKR", timezone: "Asia/Karachi", week_start: 1 });
    const text = JSON.stringify(file);
    for (const k of ["user_id", "change_seq", "old-user", "_pending", "app_lock_enabled"]) expect(text).not.toContain(k);
  });

  it("refuses files that are not backups, are newer, or have been tampered with", () => {
    expect(() => parseBackup("hello")).toThrow(BackupError);
    expect(() => parseBackup(JSON.stringify({ format: "other" }))).toThrow("not a BudgetBook backup");
    expect(() => parseBackup(JSON.stringify({ ...file, version: 99 }))).toThrow("newer version");
    const broken = structuredClone(file) as BackupFile;
    broken.journal_entries[1].postings[0].amount += 1;
    expect(() => parseBackup(JSON.stringify(broken))).toThrow("does not balance");
    const orphan = structuredClone(file) as BackupFile;
    orphan.journal_entries[1].postings[0].account_id = "nowhere";
    expect(() => parseBackup(JSON.stringify(orphan))).toThrow("missing account");
  });
});

describe("checksum", () => {
  it("opens a sealed backup, and refuses one changed after it was made", async () => {
    const text = await sealBackup(makeBackup(source, "2026-11-29T10:00:00Z"));
    expect(JSON.parse(text).checksum).toMatch(/^[0-9a-f]{64}$/);
    expect((await openBackup(text)).journal_entries).toHaveLength(7);
    // move money between two lines of one transaction: still balanced, but not what was saved
    const edited = JSON.parse(text);
    edited.journal_entries[1].postings[0].amount += 100;
    edited.journal_entries[1].postings[1].amount -= 100;
    await expect(openBackup(JSON.stringify(edited))).rejects.toThrow("changed or damaged");
    const { checksum: _c, ...unsealed } = edited;
    void _c;
    await expect(openBackup(JSON.stringify(unsealed))).rejects.toThrow("changed or damaged");
  });
});

describe("restore into a new account", () => {
  const file = parseBackup(JSON.stringify(makeBackup(source, "2026-11-29T10:00:00Z")));
  const plan = planRestore(file, target);
  const restored = applyWrites(plan);

  it("gives identical balances, net worth, income and spending", () => {
    const before = livePostings({ entries, postings });
    const after = livePostings(restored);
    const byName = (ledger: Pick<Ledger, "accounts">, balances: Map<string, number>) =>
      Object.fromEntries(ledger.accounts.filter((a) => !a.is_system && !a.deleted_at).map((a) => [a.name, balances.get(a.id) ?? 0]));
    expect(byName(restored, accountBalances(after, "2026-12-31"))).toEqual(byName({ accounts }, accountBalances(before, "2026-12-31")));
    expect(balanceSheet(restored.accounts, accountBalances(after, "2026-12-31"), "PKR").netWorth)
      .toBe(balanceSheet(accounts, accountBalances(before, "2026-12-31"), "PKR").netWorth);
    expect(periodTotals(after, restored.categories, "2026-01-01", "2026-12-31", "PKR")).toEqual(periodTotals(before, categories, "2026-01-01", "2026-12-31", "PKR"));
  });

  it("reuses built-in categories and the equity account, and adds the rest once", () => {
    const cats = plan.writes.filter((w) => w.entity === "categories");
    expect(cats.map((w) => w.data?.name)).toEqual(["Pets", "Eating out"]);
    expect(cats[1].data?.parent_id).toBe("n-food"); // its main category is the account's own Food
    expect(plan.writes.some((w) => w.entity === "accounts" && w.data?.kind === "equity")).toBe(false);
    const opening = plan.writes.find((w) => w.entity === "journal_entries" && w.data?.type === "opening_balance")!;
    expect((opening.data!.postings as Posting[]).some((p) => p.account_id === "new-eq")).toBe(true);
    const repay = plan.writes.find((w) => w.data?.type === "loan_repay")!;
    expect((repay.data!.postings as Posting[]).some((p) => p.category_id === "n-interest")).toBe(true);
  });

  it("uses new ids everywhere, with every reference rewritten", () => {
    const text = JSON.stringify(plan.writes);
    const refs = [...text.matchAll(/"(id|account_id|category_id|parent_id|recurring_rule_id)":"([^"]+)"/g)].map((m) => m[2]);
    const old = new Set(["bank", "card", "loan", "eq", "e3", RULE, "t1", "t2", "b1", "food", "eating", "pets", "salary", "interest"]);
    expect(refs.filter((r) => old.has(r))).toEqual([]);
    const card = plan.writes.find((w) => w.entity === "accounts" && w.data?.kind === "credit_card")!;
    expect(plan.writes.find((w) => w.entity === "credit_card_details")).toMatchObject({ id: card.id, data: { credit_limit: 200_000_00, last4: "4321" } });
    expect(plan.writes.find((w) => w.entity === "budgets")?.data?.category_id).toBe("n-food");
  });

  it("gives a recurring occurrence the id its new rule would, so it is never recorded twice", () => {
    const rule = plan.writes.find((w) => w.entity === "recurring_rules")!;
    const salary = plan.writes.find((w) => w.entity === "journal_entries" && w.data?.recurring_rule_id)!;
    expect(salary.id).toBe(recurrenceEntryId(rule.id, "2026-01-05"));
    expect((salary.data!.postings as Posting[]).map((p) => p.id)).toEqual([0, 1].map((i) => recurrencePostingId(salary.id, i)));
    const template = rule.data!.template as { postings: Posting[] };
    expect(template.postings.map((p) => p.account_id ?? p.category_id)).toEqual([expect.any(String), "n-salary"]);
    expect(template.postings[0].account_id).not.toBe("bank");
  });

  it("writes in an order the server accepts: settings, categories, accounts, details, rules, budgets, transactions", () => {
    const order = [...new Set(plan.writes.map((w) => w.entity))];
    expect(order).toEqual(["profiles", "categories", "accounts", "credit_card_details", "loan_details", "recurring_rules", "budgets", "journal_entries"]);
    expect(plan.counts).toEqual({ accounts: 3, categories: 2, transactions: 7, budgets: 1, recurring: 1 });
  });

  it("is refused into an account that already has data", () => {
    expect(() => planRestore(file, { ...target, entryCount: 1 })).toThrow("new, empty account");
    expect(() => planRestore(file, { ...target, accounts: [...target.accounts, { id: "x", kind: "bank", is_system: false, deleted_at: null }] })).toThrow("new, empty account");
  });
});
