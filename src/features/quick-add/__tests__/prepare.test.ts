import { describe, expect, it } from "vitest";
import { accountClassOf, type Account, type AccountKind, type Category, type PostingInput } from "@/domain/types";
import { prepareEntry, type QuickEntryInput } from "../prepare";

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
