import { describe, expect, it } from "vitest";
import type { LocalWrite } from "@/data/local/mutations";
import { accountBalances, livePostings, periodTotals } from "@/domain/reports";
import { accountClassOf, type Account, type AccountKind, type Category, type JournalEntry, type Posting, type PostingInput } from "@/domain/types";
import { detectDateFormat, guessMapping, ImportError, importHashes, parseCsv, parseDate, parseSignedAmount, readRows, type ColumnMapping } from "../csv";
import { classifyRows, planImport, planUndo, suggestChoices, withKind, type RowChoice } from "../plan";

const base = { user_id: "u", version: 1, created_at: "", updated_at: "", deleted_at: null, change_seq: 1 };
const account = (id: string, kind: AccountKind): Account => ({
  ...base, id, kind, class: accountClassOf(kind), name: id, institution_name: null, number_last4: null, currency: "PKR",
  color: null, icon: null, notes: null, opening_date: "2026-01-01", is_system: kind === "equity", archived_at: null, sort_order: 1,
});
const category = (id: string, kind: "income" | "expense", name = id, is_system = false): Category => ({
  ...base, id, kind, name, parent_id: null, icon: null, color: null, is_system, system_key: null, archived_at: null, sort_order: 0,
});
const accounts = [account("bank", "bank"), account("cash", "cash"), account("card", "credit_card"), account("eq", "equity")];
const categories = [category("food", "expense"), category("other", "expense", "Other", true), category("salary", "income"), category("other-in", "income", "Other Income", true)];

/** Apply a plan's writes to an in-memory ledger, as the device database would. */
function apply(ledger: { entries: JournalEntry[]; postings: Posting[] }, writes: LocalWrite[]) {
  for (const w of writes) {
    if (w.entity !== "journal_entries") continue;
    if (w.op === "delete") {
      ledger.entries = ledger.entries.map((e) => (e.id === w.id ? { ...e, deleted_at: "now" } : e));
      continue;
    }
    const { postings, ...fields } = w.data as Record<string, unknown> & { postings: PostingInput[] };
    ledger.entries.push({ ...base, id: w.id, occurred_at: null, recurring_rule_id: null, recurrence_date: null, ...fields } as unknown as JournalEntry);
    ledger.postings.push(...postings.map((p) => ({ ...p, entry_id: w.id })));
  }
}

async function prepare(csv: string, accountId: string, ledger: { entries: JournalEntry[]; postings: Posting[]; batches?: Map<string, string> }, mapping?: Partial<ColumnMapping>) {
  const cells = parseCsv(csv);
  const m = { ...guessMapping(cells), ...mapping };
  const rows = readRows(cells, m);
  const hashes = await importHashes(accountId, rows);
  const statuses = classifyRows(rows, hashes, accountId, { ...ledger, batches: ledger.batches ?? new Map() });
  const acct = accounts.find((a) => a.id === accountId)!;
  const choices = suggestChoices(rows, statuses, acct, { ...ledger, categories });
  return { cells, m, rows, hashes, statuses, choices, acct };
}

describe("parseCsv", () => {
  it("reads quotes, doubled quotes, line breaks in cells, CRLF and a BOM", () => {
    const rows = parseCsv('﻿Date,Details,Amount\r\n01/11/2026,"Coffee, large",-450\r\n02/11/2026,"Said ""hi""\nthen paid",-1200\r\n\r\n');
    expect(rows).toEqual([
      ["Date", "Details", "Amount"],
      ["01/11/2026", "Coffee, large", "-450"],
      ["02/11/2026", 'Said "hi"\nthen paid', "-1200"],
    ]);
  });

  it("finds semicolon and tab separators", () => {
    expect(parseCsv("a;b;c\n1;2;3")[1]).toEqual(["1", "2", "3"]);
    expect(parseCsv("a\tb\n1,5\t2")[1]).toEqual(["1,5", "2"]);
  });

  it("refuses empty and broken files", () => {
    expect(() => parseCsv("  \n ")).toThrow(ImportError);
    expect(() => parseCsv('a,b\n"open,1')).toThrow(/never closed/);
  });
});

describe("dates and amounts", () => {
  it("reads the common statement date styles", () => {
    expect(parseDate("05/11/2026", "dmy")).toBe("2026-11-05");
    expect(parseDate("11/05/2026", "mdy")).toBe("2026-11-05");
    expect(parseDate("2026-11-05", "dmy")).toBe("2026-11-05");
    expect(parseDate("05-Nov-2026", "mdy")).toBe("2026-11-05");
    expect(parseDate("Nov 5, 2026", "dmy")).toBe("2026-11-05");
    expect(parseDate("5.11.26", "dmy")).toBe("2026-11-05");
    expect(parseDate("05/11/2026 14:32:10", "dmy")).toBe("2026-11-05");
    expect(parseDate("31/02/2026", "dmy")).toBeNull();
    expect(parseDate("Opening balance", "dmy")).toBeNull();
  });

  it("detects day-first unless only month-first reads every date", () => {
    expect(detectDateFormat(["01/02/2026", "03/04/2026"])).toBe("dmy");
    expect(detectDateFormat(["01/02/2026", "12/25/2026"])).toBe("mdy");
    expect(detectDateFormat(["2026-01-02"])).toBe("dmy"); // ISO reads in any format
  });

  it("reads signs the way banks write them, without floating point", () => {
    expect(parseSignedAmount("-1,250.50")).toBe(-125_050);
    expect(parseSignedAmount("(1,250.50)")).toBe(-125_050);
    expect(parseSignedAmount("1,250.50 DR")).toBe(-125_050);
    expect(parseSignedAmount("1,250.50 Cr")).toBe(125_050);
    expect(parseSignedAmount("1250-")).toBe(-125_000);
    expect(parseSignedAmount("Rs. 99,999.99")).toBe(9_999_999);
    expect(parseSignedAmount("PKR -10")).toBe(-1_000);
    expect(parseSignedAmount("0.1")).toBe(10);
    expect(parseSignedAmount("")).toBeNull();
    expect(parseSignedAmount("1.234")).toBe("invalid");
    expect(parseSignedAmount("12abc")).toBe("invalid");
    expect(parseSignedAmount("=1+2")).toBe("invalid");
  });
});

describe("mapping and rows", () => {
  it("guesses columns from the headings", () => {
    const m = guessMapping(parseCsv("Txn Date,Value Date,Narration,Cheque No,Debit,Credit,Balance\n05/11/2026,05/11/2026,ATM,,500,,1000"));
    expect(m).toMatchObject({ hasHeader: true, date: 0, description: 2, reference: 3, debit: 4, credit: 5, amount: null, dateFormat: "dmy" });
    const single = guessMapping(parseCsv("Date,Description,Amount\n2026-11-05,Coffee,-450"));
    expect(single).toMatchObject({ date: 0, description: 1, amount: 2, debit: null, credit: null });
  });

  it("treats a first row of data as data", () => {
    const m = guessMapping(parseCsv("05/11/2026,Coffee,-450\n06/11/2026,Tea,-100"));
    expect(m.hasHeader).toBe(false);
    expect(readRows(parseCsv("05/11/2026,Coffee,-450"), { ...m, date: 0, description: 1, amount: 2 })).toHaveLength(1);
  });

  it("signs money out negative with debit / credit columns, and keeps unreadable rows with a reason", () => {
    const cells = parseCsv("Date,Narration,Debit,Credit\n05/11/2026,ATM,500.00,\n06/11/2026,Salary,,150000\nOpening balance,,,\n07/11/2026,Odd,5,5\n08/11/2026,Bad,abc,");
    const rows = readRows(cells, guessMapping(cells));
    expect(rows.map((r) => [r.line, r.amount, r.problem])).toEqual([
      [2, -50_000, null],
      [3, 15_000_000, null],
      [4, null, "Not a transaction: no date and no amount."],
      [5, null, "Both money out and money in are filled."],
      [6, null, "The amount is not a number."],
    ]);
  });

  it("can flip the sign for statements that show spending as positive", () => {
    const cells = parseCsv("Date,Description,Amount\n05/11/2026,Shop,2500");
    expect(readRows(cells, { ...guessMapping(cells), outIs: "positive" })[0].amount).toBe(-250_000);
  });

  it("cleans text but keeps it as text", () => {
    const cells = parseCsv('Date,Description,Amount\n05/11/2026,"=HYPERLINK(""x"")\tshop",-1');
    expect(readRows(cells, guessMapping(cells))[0].description).toBe('=HYPERLINK("x") shop');
  });
});

describe("duplicates", () => {
  const statement = "Date,Description,Amount\n05/11/2026,Coffee,-450\n05/11/2026,Coffee,-450\n06/11/2026,Salary,150000";

  it("gives identical rows in one file different fingerprints, and the same ones next time", async () => {
    const rows = readRows(parseCsv(statement), guessMapping(parseCsv(statement)));
    const a = await importHashes("bank", rows);
    const b = await importHashes("bank", rows);
    expect(new Set(a.values()).size).toBe(3);
    expect([...a.values()]).toEqual([...b.values()]);
    expect([...(await importHashes("cash", rows)).values()][0]).not.toBe([...a.values()][0]);
  });

  it("refuses rows already imported, so importing a statement twice adds nothing", async () => {
    const ledger = { entries: [] as JournalEntry[], postings: [] as Posting[], batches: new Map<string, string>() };
    const first = await prepare(statement, "bank", ledger);
    const plan = planImport({ account: first.acct, fileName: "nov.csv", mapping: first.m, rows: first.rows, hashes: first.hashes, statuses: first.statuses, choices: first.choices, accounts, categories });
    expect(plan.count).toBe(3);
    apply(ledger, plan.writes);
    ledger.batches.set(plan.batchId, "bank");

    const again = await prepare(statement, "bank", ledger);
    expect([...again.statuses.values()].map((s) => s.status)).toEqual(["imported", "imported", "imported"]);
    const second = planImport({ account: again.acct, fileName: "nov.csv", mapping: again.m, rows: again.rows, hashes: again.hashes, statuses: again.statuses, choices: new Map([...again.choices].map(([k, c]) => [k, { ...c, include: true }])), accounts, categories });
    expect(second.count).toBe(0);
    expect(second.writes).toEqual([]);

    // a longer statement that overlaps: only the new row comes in, and a second coffee on another day is not a duplicate
    const longer = await prepare(`${statement}\n07/11/2026,Coffee,-450`, "bank", ledger);
    expect([...longer.statuses.values()].map((s) => s.status)).toEqual(["imported", "imported", "imported", "new"]);
  });

  it("flags a hand-entered transaction with the same amount within 3 days, once", async () => {
    const ledger = { entries: [] as JournalEntry[], postings: [] as Posting[] };
    apply(ledger, [{ entity: "journal_entries", id: "typed", op: "upsert", data: { type: "expense", occurred_on: "2026-11-03", import_hash: null, import_batch_id: null, status: "posted", postings: [
      { id: "p1", account_id: "bank", category_id: null, amount: -45_000, currency: "PKR" },
      { id: "p2", account_id: null, category_id: "food", amount: 45_000, currency: "PKR" },
    ] } }]);
    const r = await prepare(statement, "bank", ledger);
    expect([...r.statuses.values()].map((s) => s.status)).toEqual(["possible", "new", "new"]);
    expect([...r.choices.values()].map((c) => c.include)).toEqual([false, true, true]);
  });
});

describe("planImport", () => {
  it("never counts a card payment or a transfer as income or spending, across both statements", async () => {
    const ledger = { entries: [] as JournalEntry[], postings: [] as Posting[], batches: new Map<string, string>() };
    // bank statement: salary in, a grocery spend, a card payment out, cash withdrawn
    const bank = await prepare("Date,Description,Debit,Credit\n01/11/2026,Salary,,200000\n02/11/2026,Grocery,5000,\n10/11/2026,Card payment,30000,\n11/11/2026,ATM,10000,", "bank", ledger);
    const choices = new Map(bank.choices);
    choices.set(2, { ...choices.get(2)!, categoryId: "salary" });
    choices.set(3, { ...choices.get(3)!, categoryId: "food" });
    choices.set(4, { ...withKind(choices.get(4)!, "card_payment_out", categories), otherAccountId: "card" });
    choices.set(5, { ...withKind(choices.get(5)!, "transfer_out", categories), otherAccountId: "cash" });
    const bankPlan = planImport({ account: bank.acct, fileName: "bank.csv", mapping: bank.m, rows: bank.rows, hashes: bank.hashes, statuses: bank.statuses, choices, accounts, categories });
    expect(bankPlan.errors.size).toBe(0);
    expect(bankPlan.writes[0]).toMatchObject({ entity: "import_batches", data: { account_id: "bank", row_count: 4, status: "imported" } });
    apply(ledger, bankPlan.writes);
    ledger.batches.set(bankPlan.batchId, "bank");

    // card statement: two purchases, and the same payment seen from the card's side
    const card = await prepare("Date,Description,Amount\n03/11/2026,Shop,25000\n04/11/2026,Food,5000\n10/11/2026,Payment received,-30000", "card", ledger, { outIs: "positive" });
    expect([...card.statuses.values()].map((s) => s.status)).toEqual(["new", "new", "possible"]);
    const cardPlan = planImport({ account: card.acct, fileName: "card.csv", mapping: card.m, rows: card.rows, hashes: card.hashes, statuses: card.statuses, choices: card.choices, accounts, categories });
    expect(cardPlan.count).toBe(2); // the payment is not imported twice
    apply(ledger, cardPlan.writes);

    const live = livePostings(ledger);
    const totals = periodTotals(live, categories, "2026-11-01", "2026-11-30", "PKR");
    expect(totals.income).toBe(20_000_000);
    expect(totals.expense).toBe(500_000 + 2_500_000 + 500_000);
    const balances = accountBalances(live, "2026-11-30");
    expect(balances.get("bank")).toBe(20_000_000 - 500_000 - 3_000_000 - 1_000_000);
    expect(balances.get("cash")).toBe(1_000_000);
    expect(balances.get("card")).toBe(-3_000_000 + 3_000_000); // owed: purchases minus the payment
    for (const e of ledger.entries) expect(ledger.postings.filter((p) => p.entry_id === e.id).reduce((s, p) => s + p.amount, 0)).toBe(0);
  });

  it("explains what each ticked row still needs, and imports nothing for it", async () => {
    const r = await prepare("Date,Description,Amount\n05/11/2026,To savings,-1000\n06/11/2026,Coffee,-450", "bank", { entries: [], postings: [] });
    const choices = new Map<number, RowChoice>(r.choices);
    choices.set(2, withKind(choices.get(2)!, "transfer_out", categories));
    const plan = planImport({ account: r.acct, fileName: "x.csv", mapping: r.m, rows: r.rows, hashes: r.hashes, statuses: r.statuses, choices, accounts, categories });
    expect(plan.errors.get(2)).toBe("Choose the other account.");
    expect(plan.count).toBe(1);
  });

  it("remembers the category last used for the same description", async () => {
    const ledger = { entries: [] as JournalEntry[], postings: [] as Posting[] };
    apply(ledger, [{ entity: "journal_entries", id: "old", op: "upsert", data: { type: "expense", occurred_on: "2026-10-01", description: "COFFEE", status: "posted", postings: [
      { id: "p1", account_id: "bank", category_id: null, amount: -100, currency: "PKR" },
      { id: "p2", account_id: null, category_id: "food", amount: 100, currency: "PKR" },
    ] } }]);
    const r = await prepare("Date,Description,Amount\n05/11/2026,Coffee,-450\n06/11/2026,Petrol,-9000", "bank", ledger);
    expect([...r.choices.values()].map((c) => c.categoryId)).toEqual(["food", "other"]);
  });

  it("undo deletes the import's transactions and marks it undone", () => {
    const entries = [
      { id: "a", import_batch_id: "b1", deleted_at: null },
      { id: "b", import_batch_id: "b1", deleted_at: "x" },
      { id: "c", import_batch_id: "b2", deleted_at: null },
    ];
    expect(planUndo("b1", entries)).toEqual([
      { entity: "journal_entries", id: "a", op: "delete" },
      { entity: "import_batches", id: "b1", op: "upsert", data: { status: "undone" } },
    ]);
  });
});
