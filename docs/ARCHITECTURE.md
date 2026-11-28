# Architecture

The full Phase 1 architecture (approved 28 November 2026) lives in the project's architecture document. This file summarises the decisions the code depends on, so they travel with the repository.

## Key decisions

| # | Decision | Where in the code |
| --- | --- | --- |
| 1 | Double-entry ledger: `journal_entries` plus `postings` that sum to zero; income and expense categories act as accounts | `supabase/migrations/*_core_schema.sql`, `src/domain/posting-rules.ts` |
| 2 | Balances are derived from postings, never stored | `v_account_balances` and other views in `*_rls_and_views.sql` |
| 3 | Money is integer minor units (paisa), never floating point | `src/domain/money.ts`, `bigint` columns |
| 4 | Local first: the UI reads and writes Dexie; an outbox queues changes | `src/data/local/` |
| 5 | All server writes go through `sync_push`, one savepoint per mutation, validated and idempotent | `*_sync_functions.sql` |
| 6 | Conflicts on financial fields (type, date, status, postings) are never auto-resolved; the losing version is kept | `_apply_mutation`, `sync_conflicts`, `src/data/sync/engine.ts` |
| 7 | RLS on every table; clients may only `select`; composite foreign keys pin rows to their owner | `*_rls_and_views.sql` |
| 8 | Next.js as a client-rendered static export; the service worker precaches every screen | `next.config.ts`, `src/sw/sw.ts`, `scripts/build-sw.mjs` |
| 9 | Recurring occurrences use deterministic ids (UUID v5 of rule + date) and a unique index | `src/domain/ids.ts`, `uq_recurring_occurrence` |

## Posting rules (sign: debit positive, credit negative)

| Type | Lines | Counts as |
| --- | --- | --- |
| Expense | cash-like account −X, expense categories +X | expense |
| Income | cash-like account +X, income categories −X | income |
| Transfer | from −X, to +X | nothing |
| Card purchase | card −X, expense categories +X | expense, once |
| Card payment | bank −X, card +X | nothing |
| Card refund | card +X, expense categories −X | negative expense |
| Borrow | cash +X, loan payable −X | nothing |
| Repay loan | cash −(P+I), loan payable +P, interest expense +I | interest only |
| Lend | receivable +X, cash −X | nothing |
| Collect | cash +(P+I), receivable −P, interest income −I | interest only |
| Opening balance / adjustment | account ±X, opening balance equity ∓X | nothing |

The same rules are enforced twice: in `src/domain/posting-rules.ts` (instant feedback, offline) and in `public.validate_entry()` (the source of truth).

## Sync protocol

1. A local write stores the row and an outbox item `{mutation_id, entity, op, id, base_version, data, changed}` in one Dexie transaction.
2. `sync_push(device_id, mutations[])` applies each mutation in its own savepoint and returns `applied`, `conflict` or `rejected`. Retried mutation ids return the stored result.
3. `sync_pull(device_id, since, limit)` returns every row with `change_seq > since`, entries with their postings, in pages.
4. Pull never overwrites a row with unsent local changes; the server copy is kept aside to restore if the local change loses a conflict.
5. Sync runs on launch, on return to the foreground, on reconnect, 2 seconds after a write, and every 60 seconds while open (iOS Safari has no Background Sync).

## Dashboard figures

All figures are calculated on the device from the ledger (`src/domain/reports.ts`), so they work offline and update as soon as a change is saved or synced. Nothing is stored or hard-coded.

| Figure | Formula |
| --- | --- |
| Account balance | Sum of the account's postings dated on or before the end of the period (or today, if earlier) |
| Total assets | Balances of bank, savings, current, cash, loans given and other assets |
| Total liabilities | What is owed on credit cards, loans taken and other liabilities (shown as a positive number) |
| Net worth | Total assets minus total liabilities |
| Bank balance / cash | Balances of bank, savings and current accounts / cash accounts |
| Card outstanding | What is owed across credit cards |
| Income | Minus the sum of postings to income categories in the period |
| Spending | Sum of postings to expense categories in the period (refunds reduce it) |
| Saved | Income minus spending; the savings rate is saved divided by income |
| Budget used | Spending in budgeted categories (subcategories roll up) divided by the budgets for every month the period touches; nested budgets are not counted twice |
| Upcoming bills | Repeating payments not yet entered, and card statements with money still owed after later payments, due in the next 30 days or already late |

Rules that follow from the ledger: transfers, card payments, loan principal and opening balances have no category lines, so they never count as income or spending; a card purchase is spending once, when it happens; deleted and void entries are ignored; amounts in another currency are left out of totals and flagged, never converted with an invented rate. Account class comes from the account kind, so an account created offline counts before its first sync.

## Accounts and credit cards

Account history, card statements and available credit are calculated from postings in `src/domain/accounts.ts`; writes are prepared and validated in `src/features/accounts/prepare-account.ts`.

- **Opening balance** is one `opening_balance` entry against the system "Opening balance equity" account. Editing it rewrites that entry in place; it is never income.
- **Correct balance** books the difference between the ledger and what the bank shows as an `adjustment` entry against equity. It is not income or spending.
- **Add money / Spend / Transfer** on an account open Quick Add as income, expense or transfer with the account filled in, so every movement keeps its proper meaning.
- **Archive** sets `archived_at`. History stays, the balance still counts in net worth, and the database rejects new entries dated after the archive date. Accounts are never deleted.
- **Type and currency** are fixed once an account has transactions (also enforced by `tg_account_guard`).
- **Card statements**: a cycle runs from the day after one statement date to the next. Statement balance = previous balance + purchases + other charges - payments - refunds. What is still to pay is the statement balance minus payments made after the statement date. Statements are calculated, so a late correction to an old purchase shows up in that statement.
- **Available credit** = credit limit - amount owed; utilisation = owed / limit.
- Only the last four digits of an account or card number are stored or shown (`•••• 1234`).
