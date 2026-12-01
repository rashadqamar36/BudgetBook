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
const postingsOf = (r: ReturnType<typeof prepareEntry>) => (r.ok ? (r.value.write!.data!.postings as PostingInput[]) : []);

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

describe("prepareEntry: details and edits", () => {
  const saved = (r: ReturnType<typeof prepareEntry>) => {
    if (!r.ok || !r.value.write) throw new Error("expected a write");
    const data = r.value.write.data!;
    const entry = { ...base, id: r.value.id, type: data.type, occurred_on: data.occurred_on, occurred_at: null, description: data.description ?? null,
      payee_or_source: data.payee_or_source ?? null, reference: data.reference ?? null, notes: data.notes ?? null, payment_method: data.payment_method ?? null,
      recurring_rule_id: null, recurrence_date: null, import_batch_id: null, import_hash: null, status: "posted" } as unknown as import("@/domain/types").JournalEntry;
    const postings = (data.postings as PostingInput[]).map((p) => ({ ...p, entry_id: r.value.id }));
    return { entry, postings };
  };

  it("keeps the source of income, the method of an expense and the reference of a transfer, and nothing else", () => {
    const inc = prepareEntry(input({ type: "income", toAccountId: "bank", categoryId: "salary", source: " Acme Ltd ", reference: "x", paymentMethod: "cash" }), accounts, categories);
    expect(inc.ok && inc.value.write!.data).toMatchObject({ payee_or_source: "Acme Ltd", reference: null, payment_method: null });
    const exp = prepareEntry(input({ fromAccountId: "cash", categoryId: "food", paymentMethod: "cash", source: "ignored" }), accounts, categories);
    expect(exp.ok && exp.value.write!.data).toMatchObject({ payment_method: "cash", payee_or_source: null });
    const tr = prepareEntry(input({ type: "transfer", fromAccountId: "bank", toAccountId: "cash", reference: " FT-123 " }), accounts, categories);
    expect(tr.ok && tr.value.write!.data).toMatchObject({ reference: "FT-123", payment_method: null });
  });

  it("rejects an unknown payment method and an over-long reference", () => {
    const r = prepareEntry(input({ fromAccountId: "bank", categoryId: "food", paymentMethod: "crypto" }), accounts, categories);
    expect(!r.ok && r.errors.paymentMethod).toBeTruthy();
    const t = prepareEntry(input({ type: "transfer", fromAccountId: "bank", toAccountId: "cash", reference: "x".repeat(121) }), accounts, categories);
    expect(!t.ok && t.errors.reference).toBeTruthy();
  });

  it("an unchanged edit writes nothing", () => {
    const existing = saved(prepareEntry(input({ fromAccountId: "bank", categoryId: "food", description: "Lunch" }), accounts, categories));
    const r = prepareEntry(input({ fromAccountId: "bank", categoryId: "food", description: "Lunch" }), accounts, categories, existing);
    expect(r.ok && r.value.write).toBeNull();
    expect(r.ok && r.value.id).toBe(existing.entry.id);
  });

  it("an edit to the description sends only the description, not the postings", () => {
    const existing = saved(prepareEntry(input({ fromAccountId: "bank", categoryId: "food", description: "Lunch" }), accounts, categories));
    const r = prepareEntry(input({ fromAccountId: "bank", categoryId: "food", description: "Dinner" }), accounts, categories, existing);
    expect(r.ok && r.value.write).toEqual({ entity: "journal_entries", id: existing.entry.id, op: "upsert", data: { description: "Dinner" } });
  });

  it("an edit to the amount or account replaces the postings, still balanced", () => {
    const existing = saved(prepareEntry(input({ fromAccountId: "bank", categoryId: "food" }), accounts, categories));
    const r = prepareEntry(input({ fromAccountId: "cash", categoryId: "food", amount: 99_000 }), accounts, categories, existing);
    const lines = postingsOf(r);
    expect(lines.map((p) => [p.account_id ?? p.category_id, p.amount])).toEqual([["cash", -99_000], ["food", 99_000]]);
    expect(r.ok && Object.keys(r.value.write!.data!)).toEqual(["postings"]);
  });

  it("changing an expense into a card purchase moves it to the card, still counted once", () => {
    const existing = saved(prepareEntry(input({ fromAccountId: "bank", categoryId: "food" }), accounts, categories));
    const r = prepareEntry(input({ type: "card_purchase", cardAccountId: "card", categoryId: "food" }), accounts, categories, existing);
    expect(r.ok && r.value.write!.data).toMatchObject({ type: "card_purchase" });
    expect(postingsOf(r).map((p) => [p.account_id ?? p.category_id, p.amount])).toEqual([["card", -125_000], ["food", 125_000]]);
  });

  it("an edit can keep an account archived after the entry's date, but not move the entry past it", () => {
    const arch = [...accounts.filter((a) => a.id !== "bank"), account("bank", "bank", { archived_at: "2026-11-30T10:00:00Z" })];
    const ok = prepareEntry(input({ fromAccountId: "bank", categoryId: "food", date: "2026-11-28" }), arch, categories);
    expect(ok.ok).toBe(true);
    const late = prepareEntry(input({ fromAccountId: "bank", categoryId: "food", date: "2026-12-02" }), arch, categories);
    expect(late.ok).toBe(false);
  });
});
