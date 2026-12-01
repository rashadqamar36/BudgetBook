import { describe, expect, it } from "vitest";
import { buildPostings, validateEntry } from "@/domain/posting-rules";
import { validationContext } from "@/features/quick-add/prepare";
import { accountClassOf, type Account, type AccountKind, type CreditCardDetails, type JournalEntry, type Posting, type PostingInput } from "@/domain/types";
import { prepareAccountSave, prepareAdjustment, prepareArchive, type AccountInput, type LedgerSlice } from "../prepare-account";

const base = { user_id: "u", version: 1, created_at: "", updated_at: "", deleted_at: null, change_seq: 1 };
const account = (id: string, kind: AccountKind, extra: Partial<Account> = {}): Account => ({
  ...base, id, kind, class: accountClassOf(kind), name: id, institution_name: null, number_last4: null, currency: "PKR",
  color: null, icon: null, notes: null, opening_date: "2026-01-01", is_system: kind === "equity", archived_at: null, sort_order: 1, ...extra,
});
const entry = (id: string, type: JournalEntry["type"], date: string): JournalEntry => ({
  ...base, id, type, occurred_on: date, occurred_at: null, description: null, payee_or_source: null, reference: null, notes: null,
  payment_method: null, recurring_rule_id: null, recurrence_date: null, import_batch_id: null, import_hash: null, status: "posted",
});

const bank = account("bank", "bank", { opening_date: "2026-11-01" });
const eq = account("eq", "equity");
const opening = entry("open1", "opening_balance", "2026-11-01");
const openingLines: Posting[] = buildPostings({ type: "opening_balance", accountId: "bank", equityAccountId: "eq", amount: 50_000_00 }, "PKR").map((p) => ({ ...p, entry_id: "open1" }));
const ledger: LedgerSlice = { accounts: [bank, eq], entries: [opening], postings: openingLines, equityAccountId: "eq" };
const lines = (w: { data?: Record<string, unknown> }) => (w.data!.postings as PostingInput[]).map((p) => [p.account_id, p.amount]);

const bankInput: AccountInput = { kind: "bank", name: "bank", currency: "PKR", openingDate: "2026-11-01", openingBalance: 50_000_00 };
const cardInput: AccountInput = { kind: "credit_card", name: "HBL Visa", cardName: "Platinum", network: "visa", last4: "4321", currency: "PKR", openingDate: "2026-11-01", openingBalance: 2_500_000, creditLimit: 50_000_000, statementDay: 20, dueDay: 10, color: "#2563eb", icon: "credit-card" };

describe("creating accounts", () => {
  it("creates a bank account with its opening balance against equity", () => {
    const r = prepareAccountSave({ ...bankInput, name: "Meezan", notes: "  salary account  ", color: "#16a34a", icon: "landmark" }, null, ledger);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const [acct, open] = r.value.writes;
    expect(acct).toMatchObject({ entity: "accounts", data: { kind: "bank", name: "Meezan", notes: "salary account", color: "#16a34a", icon: "landmark", sort_order: 2 } });
    expect(open.data).toMatchObject({ type: "opening_balance", occurred_on: "2026-11-01" });
    expect(lines(open)).toEqual([[r.value.id, 50_000_00], ["eq", -50_000_00]]);
  });

  it("creates a card: details plus what is owed as a liability", () => {
    const r = prepareAccountSave(cardInput, null, ledger);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.value.writes.map((w) => w.entity)).toEqual(["accounts", "credit_card_details", "journal_entries"]);
    expect(r.value.writes[1]).toMatchObject({ id: r.value.id, data: { card_name: "Platinum", network: "visa", statement_day: 20, due_day: 10, credit_limit: 50_000_000 } });
    expect(lines(r.value.writes[2])[0][1]).toBe(-2_500_000);
  });

  it("needs no opening entry or equity account for an empty wallet", () => {
    const r = prepareAccountSave({ kind: "cash", name: "Wallet", currency: "PKR", openingDate: "2026-11-01", openingBalance: null }, null, { ...ledger, equityAccountId: null });
    expect(r.ok && r.value.writes.length).toBe(1);
  });

  it("validates names, last 4 digits, colours and card days", () => {
    const r = prepareAccountSave({ ...cardInput, name: "BANK", last4: "12345", color: "red", statementDay: 0, dueDay: null }, null, ledger);
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(Object.keys(r.errors).sort()).toEqual(["color", "dueDay", "last4", "name", "statementDay"]);
  });
});

describe("editing accounts", () => {
  it("sends only the fields that changed", () => {
    const r = prepareAccountSave({ ...bankInput, notes: "joint" }, bank, ledger);
    expect(r.ok && r.value.writes).toEqual([{ entity: "accounts", id: "bank", op: "upsert", data: { notes: "joint" } }]);
  });

  it("rewrites the opening entry in place when the opening balance changes", () => {
    const r = prepareAccountSave({ ...bankInput, openingBalance: 60_000_00 }, bank, ledger);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.value.writes).toHaveLength(1);
    expect(r.value.writes[0].id).toBe("open1");
    expect(lines(r.value.writes[0])).toEqual([["bank", 60_000_00], ["eq", -60_000_00]]);
  });

  it("removes the opening entry when the opening balance becomes zero", () => {
    const r = prepareAccountSave({ ...bankInput, openingBalance: null }, bank, ledger);
    expect(r.ok && r.value.writes).toEqual([{ entity: "journal_entries", id: "open1", op: "delete" }]);
  });

  it("locks type and currency once the account has transactions", () => {
    const r = prepareAccountSave({ ...bankInput, kind: "savings", currency: "USD" }, bank, ledger);
    expect(r.ok || Object.keys(r.errors).sort()).toEqual(["currency", "kind"]);
    const fresh = account("fresh", "bank");
    expect(prepareAccountSave({ ...bankInput, name: "fresh", kind: "savings", openingBalance: null }, fresh, ledger).ok).toBe(true);
    expect(prepareAccountSave({ ...cardInput, name: "fresh" }, fresh, ledger).ok).toBe(false);
  });

  it("edits card details", () => {
    const card = account("card", "credit_card");
    const details: CreditCardDetails = { ...base, id: "card", card_name: "Platinum", network: "visa", credit_limit: 50_000_000, statement_day: 20, due_day: 10, due_days_after_statement: null, last4: null };
    const r = prepareAccountSave({ ...cardInput, name: "card", last4: "", openingBalance: null, creditLimit: 60_000_000 }, { ...card, card: details }, { ...ledger, accounts: [...ledger.accounts, card] });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.value.writes.find((w) => w.entity === "credit_card_details")).toEqual({ entity: "credit_card_details", id: "card", op: "upsert", data: { credit_limit: 60_000_000 } });
  });
});

describe("archive and balance correction", () => {
  it("archives and restores", () => {
    expect(prepareArchive(bank, true, "2026-11-29").data).toEqual({ archived_at: "2026-11-29T12:00:00.000Z" });
    expect(prepareArchive(bank, false, "2026-11-29").data).toEqual({ archived_at: null });
  });

  it("archives on the person's own day: entries dated today stay valid after midnight in Pakistan", () => {
    // 02:30 on 29 Nov in Karachi is still 28 Nov in UTC
    const stamp = prepareArchive(bank, true, "2026-11-29").data!.archived_at as string;
    expect(stamp.slice(0, 10)).toBe("2026-11-29");
    const ctx = validationContext([{ ...bank, archived_at: stamp }, account("eq", "equity")], []);
    const entry = (d: string) => validateEntry({ type: "adjustment", occurred_on: d }, buildPostings({ type: "adjustment", accountId: bank.id, equityAccountId: "eq", amount: 100 }, "PKR"), ctx);
    expect(entry("2026-11-29").some((e) => e.includes("archived"))).toBe(false);
    expect(entry("2026-11-30").some((e) => e.includes("archived"))).toBe(true);
  });

  it("books the difference as an adjustment, not income or spending", () => {
    const r = prepareAdjustment(bank, 50_000_00, 48_750_00, "2026-11-28", ledger);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.value.difference).toBe(-1_250_00);
    expect(r.value.write.data).toMatchObject({ type: "adjustment" });
    expect(lines(r.value.write)).toEqual([["bank", -1_250_00], ["eq", 1_250_00]]);
  });

  it("corrects what is owed on a card", () => {
    const card = account("card", "credit_card");
    const r = prepareAdjustment(card, 10_000_00, 12_000_00, "2026-11-28", { ...ledger, accounts: [...ledger.accounts, card] });
    expect(r.ok && lines(r.value.write)).toEqual([["card", -2_000_00], ["eq", 2_000_00]]);
  });

  it("refuses no-op corrections and empty values", () => {
    expect(prepareAdjustment(bank, 100, 100, "2026-11-28", ledger).ok).toBe(false);
    expect(prepareAdjustment(bank, 100, null, "2026-11-28", ledger).ok).toBe(false);
  });
});
