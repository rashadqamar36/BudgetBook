import { describe, expect, it } from "vitest";
import { accountHistory, cardStatements, cardSummary, hasTransactions, maskedNumber, nextStatementDate, openingEntry } from "../accounts";
import { buildPostings, type EntryDraft } from "../posting-rules";
import type { CreditCardDetails, JournalEntry, Posting } from "../types";

const base = { user_id: "u", version: 1, updated_at: "", deleted_at: null, change_seq: 1 };
let n = 0;
function ledger(rows: [string, EntryDraft, Partial<JournalEntry>?][]) {
  const entries: JournalEntry[] = [];
  const postings: Posting[] = [];
  for (const [date, draft, extra] of rows) {
    const id = `e${String(++n).padStart(3, "0")}`;
    entries.push({
      ...base, id, type: draft.type, occurred_on: date, occurred_at: null, description: null, payee_or_source: null, reference: null, notes: null,
      payment_method: null, recurring_rule_id: null, recurrence_date: null, import_batch_id: null, import_hash: null, status: "posted",
      created_at: `${date}T00:00:0${n % 10}Z`, ...extra,
    });
    for (const p of buildPostings(draft, "PKR")) postings.push({ ...p, entry_id: id });
  }
  return { entries, postings };
}

const card: CreditCardDetails = { ...base, id: "card", created_at: "", card_name: "Visa", network: "visa", credit_limit: 200_000_00, statement_day: 20, due_day: 8, due_days_after_statement: null, last4: "4321" };
const L = ledger([
  ["2026-09-01", { type: "opening_balance", accountId: "bank", equityAccountId: "eq", amount: 500_000_00 }],
  ["2026-09-25", { type: "card_purchase", cardAccountId: "card", lines: [{ categoryId: "food", amount: 10_000_00 }] }],
  ["2026-10-05", { type: "card_purchase", cardAccountId: "card", lines: [{ categoryId: "fuel", amount: 5_000_00 }] }],
  ["2026-10-08", { type: "card_payment", fromAccountId: "bank", cardAccountId: "card", amount: 3_000_00 }],
  ["2026-10-10", { type: "card_refund", cardAccountId: "card", lines: [{ categoryId: "food", amount: 1_000_00 }] }],
  ["2026-10-20", { type: "card_purchase", cardAccountId: "card", lines: [{ categoryId: "food", amount: 2_000_00 }] }],
  ["2026-10-21", { type: "card_purchase", cardAccountId: "card", lines: [{ categoryId: "food", amount: 4_000_00 }] }],
  ["2026-11-02", { type: "card_payment", fromAccountId: "bank", cardAccountId: "card", amount: 13_000_00 }],
  ["2026-11-03", { type: "card_purchase", cardAccountId: "card", lines: [{ categoryId: "food", amount: 9_999_00 }] }, { deleted_at: "2026-11-04T00:00:00Z" }],
  ["2026-12-15", { type: "card_purchase", cardAccountId: "card", lines: [{ categoryId: "food", amount: 7_000_00 }] }],
]);

describe("account history", () => {
  it("runs a balance through every live entry, oldest first", () => {
    const rows = accountHistory({ id: "bank", kind: "bank" }, L.entries, L.postings);
    expect(rows.map((r) => [r.date, r.change, r.balance])).toEqual([
      ["2026-09-01", 500_000_00, 500_000_00],
      ["2026-10-08", -3_000_00, 497_000_00],
      ["2026-11-02", -13_000_00, 484_000_00],
    ]);
  });

  it("shows a card as an amount owed", () => {
    const rows = accountHistory({ id: "card", kind: "credit_card" }, L.entries, L.postings);
    expect(rows[0]).toMatchObject({ change: 10_000_00, balance: 10_000_00 });
    expect(rows.at(-1)).toMatchObject({ date: "2026-12-15", change: 7_000_00, balance: 11_000_00 });
  });

  it("knows the opening balance entry and whether the account is in use", () => {
    expect(openingEntry("bank", L.entries, L.postings)?.amount).toBe(500_000_00);
    expect(openingEntry("card", L.entries, L.postings)).toBeNull();
    expect(hasTransactions("card", L.entries, L.postings)).toBe(true);
    expect(hasTransactions("wallet", L.entries, L.postings)).toBe(false);
  });
});

describe("card statements", () => {
  const [current, nov, oct, sep] = cardStatements(card, L.entries, L.postings, "2026-11-28", 3);

  it("finds the cycles and due dates", () => {
    expect(nextStatementDate(20, "2026-11-20")).toBe("2026-12-20");
    expect([current.from, current.closesOn, current.dueOn, current.open]).toEqual(["2026-11-21", "2026-12-20", "2027-01-08", true]);
    expect([oct.from, oct.closesOn, oct.dueOn]).toEqual(["2026-09-21", "2026-10-20", "2026-11-08"]);
    expect([sep.from, sep.closesOn]).toEqual(["2026-08-21", "2026-09-20"]);
  });

  it("adds up a closed statement and what is still owed on it", () => {
    // 25 Sep 10,000 + 5 Oct 5,000 + 20 Oct 2,000 - payment 3,000 - refund 1,000
    expect(oct).toMatchObject({ openingBalance: 0, purchases: 17_000_00, payments: 3_000_00, credits: 1_000_00, closingBalance: 13_000_00 });
    // paid 13,000 on 2 Nov: settled (the 21 Oct purchase belongs to the next cycle)
    expect(oct.paidAfterClose).toBe(13_000_00);
    expect(oct.remaining).toBe(0);
    expect(sep.closingBalance).toBe(0);
  });

  it("keeps the open cycle running and leaves out deleted and future lines", () => {
    // the 21 Oct purchase falls in the cycle 21 Oct to 20 Nov, with the 2 Nov payment
    expect(nov).toMatchObject({ from: "2026-10-21", closesOn: "2026-11-20", purchases: 4_000_00, payments: 13_000_00, closingBalance: 4_000_00 });
    expect(current).toMatchObject({ openingBalance: 4_000_00, purchases: 0, closingBalance: 4_000_00 });
  });
});

describe("card summary and masking", () => {
  it("works out available credit and utilisation", () => {
    expect(cardSummary(50_000_00, 200_000_00)).toEqual({ outstanding: 50_000_00, limit: 200_000_00, available: 150_000_00, utilization: 0.25 });
    expect(cardSummary(5_000_00, 0)).toMatchObject({ available: null, utilization: null });
  });

  it("only ever shows the last four digits", () => {
    expect(maskedNumber("1234")).toBe("•••• 1234");
    expect(maskedNumber("12345")).toBeNull();
    expect(maskedNumber(null)).toBeNull();
  });
});
