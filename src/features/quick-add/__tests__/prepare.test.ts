import { describe, expect, it } from "vitest";
import { accountClassOf, type Account, type AccountKind, type Category, type PostingInput } from "@/domain/types";
import { prepareAccount, prepareEntry, type QuickEntryInput } from "../prepare";

const base = { user_id: "u", version: 1, created_at: "", updated_at: "", deleted_at: null, change_seq: 1 };
const account = (id: string, kind: AccountKind, extra: Partial<Account> = {}): Account => ({
  ...base, id, kind, class: accountClassOf(kind), name: id, institution_name: null, number_last4: null, currency: "PKR",
  color: null, icon: null, notes: null, opening_date: "2026-01-01", is_system: kind === "equity", archived_at: null, sort_order: 1, ...extra,
});
const category = (id: string, kind: "income" | "expense"): Category => ({
  ...base, id, kind, name: id, parent_id: null, icon: null, color: null, is_system: false, system_key: null, archived_at: null, sort_order: 0,
});
const accounts = [account("bank", "bank"), account("cash", "cash"), account("card", "credit_card"), account("eq", "equity")];
const categories = [category("food", "expense"), category("salary", "income")];
const input = (x: Partial<QuickEntryInput>): QuickEntryInput => ({ type: "expense", amount: 125_000, date: "2026-11-28", ...x });
const postingsOf = (r: ReturnType<typeof prepareEntry>) => (r.ok ? (r.value.write.data!.postings as PostingInput[]) : []);

describe("prepareEntry", () => {
  it("builds a balanced expense", () => {
    const r = prepareEntry(input({ fromAccountId: "bank", categoryId: "food", description: "  Lunch  " }), accounts, categories);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.value.write).toMatchObject({ entity: "journal_entries", op: "upsert", data: { type: "expense", description: "Lunch", occurred_on: "2026-11-28" } });
    expect(postingsOf(r).map((p) => [p.account_id ?? p.category_id, p.amount])).toEqual([["bank", -125_000], ["food", 125_000]]);
  });

  it("builds each Quick Add type", () => {
    const cases: Partial<QuickEntryInput>[] = [
      { type: "income", toAccountId: "bank", categoryId: "salary" },
      { type: "transfer", fromAccountId: "bank", toAccountId: "cash" },
      { type: "card_purchase", cardAccountId: "card", categoryId: "food" },
      { type: "card_payment", fromAccountId: "bank", cardAccountId: "card" },
    ];
    for (const c of cases) {
      const r = prepareEntry(input(c), accounts, categories);
      expect(r.ok, c.type).toBe(true);
      expect(postingsOf(r).reduce((s, p) => s + p.amount, 0)).toBe(0);
    }
  });

  it("explains what is missing", () => {
    const r = prepareEntry(input({ amount: null }), accounts, categories);
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(Object.keys(r.errors).sort()).toEqual(["amount", "categoryId", "fromAccountId"]);
  });

  it("rejects zero, same-account transfers and bad dates", () => {
    expect(prepareEntry(input({ amount: 0, fromAccountId: "bank", categoryId: "food" }), accounts, categories).ok).toBe(false);
    const same = prepareEntry(input({ type: "transfer", fromAccountId: "bank", toAccountId: "bank" }), accounts, categories);
    expect(same.ok || same.errors.toAccountId).toBe("Choose two different accounts.");
    expect(prepareEntry(input({ date: "2026-02-30", fromAccountId: "bank", categoryId: "food" }), accounts, categories).ok).toBe(false);
  });

  it("refuses shapes the ledger forbids", () => {
    // paying an expense from a credit card must be a card purchase
    const r = prepareEntry(input({ fromAccountId: "card", categoryId: "food" }), accounts, categories);
    expect(r.ok).toBe(false);
    // an income category on an expense
    expect(prepareEntry(input({ fromAccountId: "bank", categoryId: "salary" }), accounts, categories).ok).toBe(false);
    // an archived account before its archive date is fine, after it is not
    const archived = [...accounts, account("old", "bank", { archived_at: "2026-06-01T00:00:00Z" })];
    expect(prepareEntry(input({ fromAccountId: "old", categoryId: "food" }), archived, categories).ok).toBe(false);
  });
});

describe("prepareAccount", () => {
  const card = { kind: "credit_card" as const, name: "HBL Visa", currency: "PKR", openingDate: "2026-11-01", openingBalance: 2_500_000, creditLimit: 50_000_000, statementDay: 20, dueDay: 10, last4: "4321" };

  it("creates a bank account with its opening balance", () => {
    const r = prepareAccount({ kind: "bank", name: "Meezan", currency: "PKR", openingDate: "2026-11-01", openingBalance: 10_000_000 }, "eq", accounts);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const [acct, entry] = r.value.writes;
    expect(acct).toMatchObject({ entity: "accounts", data: { kind: "bank", name: "Meezan", sort_order: 2 } });
    expect(entry.data).toMatchObject({ type: "opening_balance", occurred_on: "2026-11-01" });
    expect((entry.data!.postings as PostingInput[]).map((p) => [p.account_id, p.amount])).toEqual([[r.value.id, 10_000_000], ["eq", -10_000_000]]);
  });

  it("creates a card: details plus what is owed as a liability", () => {
    const r = prepareAccount(card, "eq", accounts);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.value.writes.map((w) => w.entity)).toEqual(["accounts", "credit_card_details", "journal_entries"]);
    expect(r.value.writes[1]).toMatchObject({ id: r.value.id, data: { statement_day: 20, due_day: 10, credit_limit: 50_000_000 } });
    expect((r.value.writes[2].data!.postings as PostingInput[])[0].amount).toBe(-2_500_000);
  });

  it("skips the opening entry for a zero balance and needs no equity account then", () => {
    const r = prepareAccount({ kind: "cash", name: "Wallet", currency: "PKR", openingDate: "2026-11-01", openingBalance: null }, null, accounts);
    expect(r.ok && r.value.writes.length).toBe(1);
  });

  it("validates names, last 4 digits and card days", () => {
    const r = prepareAccount({ ...card, name: "bank", last4: "12345", statementDay: 0, dueDay: null }, "eq", accounts);
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(Object.keys(r.errors).sort()).toEqual(["dueDay", "last4", "name", "statementDay"]);
  });
});
