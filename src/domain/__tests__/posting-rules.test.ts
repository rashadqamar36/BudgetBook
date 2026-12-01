import { describe, expect, it } from "vitest";
import { buildPostings, validateEntry, type AccountInfo, type CategoryInfo, type EntryDraft } from "../posting-rules";
import { recurrenceEntryId, isUuid, newId } from "../ids";

const A = (id: string, kind: AccountInfo["kind"], extra: Partial<AccountInfo> = {}): AccountInfo => ({
  id, kind, currency: "PKR", archived_at: null, deleted_at: null, ...extra,
});
const C = (id: string, kind: CategoryInfo["kind"]): CategoryInfo => ({ id, kind, archived_at: null, deleted_at: null });

const accounts = new Map(
  [A("bank", "bank"), A("cash", "cash"), A("card", "credit_card"), A("loan", "loan_payable"),
   A("lent", "loan_receivable"), A("eq", "equity"), A("old", "bank", { archived_at: "2026-10-01T00:00:00Z" })]
    .map((a) => [a.id, a]),
);
const categories = new Map([C("food", "expense"), C("grocery", "expense"), C("salary", "income"), C("interest", "expense")].map((c) => [c.id, c]));
const ctx = { accounts, categories };
const on = { occurred_on: "2026-11-15" };

function check(draft: EntryDraft) {
  const postings = buildPostings(draft, "PKR");
  return { postings, errors: validateEntry({ type: draft.type, ...on }, postings, ctx) };
}

const sum = (xs: { amount: number }[]) => xs.reduce((s, x) => s + x.amount, 0);
const categoryTotal = (xs: { category_id?: string | null; amount: number }[]) =>
  xs.filter((x) => x.category_id).reduce((s, x) => s + x.amount, 0);

describe("buildPostings + validateEntry", () => {
  const valid: EntryDraft[] = [
    { type: "expense", fromAccountId: "bank", lines: [{ categoryId: "food", amount: 200_000 }, { categoryId: "grocery", amount: 100_000 }] },
    { type: "income", toAccountId: "bank", lines: [{ categoryId: "salary", amount: 15_000_000 }] },
    { type: "transfer", fromAccountId: "bank", toAccountId: "cash", amount: 2_000_000 },
    { type: "card_purchase", cardAccountId: "card", lines: [{ categoryId: "food", amount: 1_250_000 }] },
    { type: "card_payment", fromAccountId: "bank", cardAccountId: "card", amount: 1_000_000 },
    { type: "card_refund", cardAccountId: "card", lines: [{ categoryId: "food", amount: 50_000 }] },
    { type: "loan_borrow", toAccountId: "cash", loanAccountId: "loan", amount: 5_000_000 },
    { type: "loan_repay", fromAccountId: "bank", loanAccountId: "loan", principal: 1_000_000, interest: 50_000, interestCategoryId: "interest" },
    { type: "loan_give", fromAccountId: "bank", loanAccountId: "lent", amount: 300_000 },
    { type: "loan_collect", toAccountId: "bank", loanAccountId: "lent", principal: 300_000 },
    { type: "opening_balance", accountId: "bank", equityAccountId: "eq", amount: 10_000_000 },
    { type: "adjustment", accountId: "cash", equityAccountId: "eq", amount: -1_500 },
  ];

  it.each(valid.map((d) => [d.type, d] as const))("%s is balanced and valid", (_t, draft) => {
    const { postings, errors } = check(draft);
    expect(errors).toEqual([]);
    expect(sum(postings)).toBe(0);
  });

  it("transfers, card payments and loans never touch income or expense", () => {
    for (const type of ["transfer", "card_payment", "loan_borrow", "loan_give", "loan_collect", "opening_balance"]) {
      const draft = valid.find((d) => d.type === type)!;
      expect(categoryTotal(buildPostings(draft, "PKR"))).toBe(0);
    }
  });

  it("a card purchase is an expense once; paying the card adds no second expense", () => {
    const purchase = buildPostings(valid[3], "PKR");
    const payment = buildPostings(valid[4], "PKR");
    expect(categoryTotal(purchase)).toBe(1_250_000);
    expect(categoryTotal(payment)).toBe(0);
  });

  it("only loan interest counts as expense on a repayment", () => {
    expect(categoryTotal(buildPostings(valid[7], "PKR"))).toBe(50_000);
  });

  it("rejects an unbalanced entry", () => {
    const errors = validateEntry({ type: "expense", ...on }, [
      { id: newId(), account_id: "bank", amount: -500, currency: "PKR" },
      { id: newId(), category_id: "food", amount: 400, currency: "PKR" },
    ], ctx);
    expect(errors).toContain("The transaction does not balance.");
  });

  it("rejects a transfer that hits a category", () => {
    const errors = validateEntry({ type: "transfer", ...on }, [
      { id: newId(), account_id: "bank", amount: -500, currency: "PKR" },
      { id: newId(), category_id: "food", amount: 500, currency: "PKR" },
    ], ctx);
    expect(errors.length).toBeGreaterThan(0);
  });

  it("rejects a plain expense paid from a credit card", () => {
    const postings = buildPostings({ type: "expense", fromAccountId: "card", lines: [{ categoryId: "food", amount: 500 }] }, "PKR");
    expect(validateEntry({ type: "expense", ...on }, postings, ctx).length).toBeGreaterThan(0);
  });

  it("rejects new postings to an archived account", () => {
    const postings = buildPostings({ type: "transfer", fromAccountId: "old", toAccountId: "cash", amount: 500 }, "PKR");
    expect(validateEntry({ type: "transfer", ...on }, postings, ctx)).toContain("Account is archived or deleted.");
  });

  it("rejects a currency that does not match the account", () => {
    const postings = buildPostings({ type: "transfer", fromAccountId: "bank", toAccountId: "cash", amount: 500 }, "USD");
    expect(validateEntry({ type: "transfer", ...on }, postings, ctx)).toContain("Line currency does not match the account currency.");
  });

  it("refuses zero, negative and fractional amounts", () => {
    expect(() => buildPostings({ type: "transfer", fromAccountId: "bank", toAccountId: "cash", amount: 0 }, "PKR")).toThrow();
    expect(() => buildPostings({ type: "transfer", fromAccountId: "bank", toAccountId: "cash", amount: -5 }, "PKR")).toThrow();
    expect(() => buildPostings({ type: "transfer", fromAccountId: "bank", toAccountId: "cash", amount: 1.5 }, "PKR")).toThrow();
    expect(() => buildPostings({ type: "transfer", fromAccountId: "bank", toAccountId: "bank", amount: 5 }, "PKR")).toThrow();
  });
});

describe("ids", () => {
  it("new ids are UUIDs and time-ordered", () => {
    const a = newId();
    const b = newId();
    expect(isUuid(a)).toBe(true);
    expect(a < b).toBe(true);
  });
  it("recurring occurrence ids are deterministic", () => {
    const rule = "c1000000-0000-4000-8000-000000000001";
    expect(recurrenceEntryId(rule, "2026-12-01")).toBe(recurrenceEntryId(rule.toUpperCase(), "2026-12-01"));
    expect(recurrenceEntryId(rule, "2026-12-01")).not.toBe(recurrenceEntryId(rule, "2027-01-01"));
    expect(() => recurrenceEntryId(rule, "12/01/2026")).toThrow();
  });
});
