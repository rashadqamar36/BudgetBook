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

## Transactions

Reading, searching and totalling the history lives in `src/domain/transactions.ts`; writes are prepared in `src/features/quick-add/prepare.ts` (entries) and `src/features/categories/prepare-category.ts` (categories).

- **Fields**: every entry has amount, date, description and notes. Income adds its **source** (`payee_or_source`); an expense adds its **payment method** (cash, debit card, bank transfer, mobile wallet, online, cheque, other; cash accounts default to Cash); transfers and card payments add a **reference**. Fields that do not belong to a type are stored empty.
- **Edit** reads the entry back into the form (`readEntry`, the reverse of `buildPostings`) and sends only the fields that changed; postings are sent only if the money moved, and then replaced as a whole set, so the entry always balances. Two devices changing the money of one entry is a conflict kept for review, never merged. An edit may keep an account or category archived after the entry's date, as the database allows.
- **Duplicate** opens a new entry with the same details dated today (receipts are not copied). **Delete** asks first, soft-deletes the entry and its receipts; balances, income and spending recalculate from what is left.
- **Search** matches description, source, reference, notes, payment method, type, account and bank names, category and parent category, and amounts with or without thousands separators. **Filters**: date range (all, this month, last month, this year, custom), type group, account, category including its subcategories. The totals above the list count only income and spending lines, so transfers and card payments never add to money in or spent.
- **Custom categories**: names are unique per kind (archived ones included), one level of subcategories, and a new category can be made from inside the entry form without losing what was typed. Archive hides a category from forms but keeps it on old entries; delete is offered only when nothing refers to it. Starter categories are never deleted, and the ones loans and card charges depend on are never archived.
- **Receipts**: JPEG, PNG, HEIC, WebP or PDF, up to 10 MB and 5 per entry. Large photos are scaled to 2,000 px JPEG on the device. The file is kept in IndexedDB (`files` table, local only) and uploaded to the private `receipts` bucket at `<user id>/<entry id>/<attachment id>.<ext>` by the sync engine before the `attachments` row is sent, so the server never points at a missing file. Offline, the receipt waits; a refused file holds back only its own row. Removed receipts are deleted from storage on the next sync. Receipts saved on another device download once and are then kept for offline viewing. Storage row level security limits each person to their own folder.

## Budgets, recurring and reminders

Pure logic in `src/domain/budgets.ts` and `src/domain/recurring.ts`; writes are prepared in `src/features/budgets/prepare-budget.ts` and `src/features/recurring/prepare-recurring.ts`. The database side is `supabase/migrations/20261129000100_budgets_recurring_reminders.sql`.

- **Budgets** are per spending category per month (one per category and month). Spent is the category lines of live entries in that month, so a card purchase counts once when it is made, a card payment or transfer never counts, and refunds lower it. A main category's budget covers its subcategories; totals use only the outermost budgets so nothing is counted twice. Each row shows allocated, spent, remaining and percent used (rounded down). A budget is *close to the limit* from its alert level (50 to 100%, default 80%) and *over* above 100%; the page shows a banner, and saving an expense that crosses a level shows a warning. "Use last month's budgets" copies the latest earlier month, skipping archived categories.
- **Recurring rules** store a transaction template (built and validated exactly like Quick Add) and a schedule: daily, weekly, monthly (a day of the month; short months use their last day) or yearly, every N, a first date and an optional end date. `next_due_on` is the rule's cursor: the earliest occurrence not dealt with. A new or rescheduled rule starts today or later and never back-fills. *Record it for me* rules are recorded by the app whenever it is open (after the first sync of the session, at most 31 per rule per run); *Remind me* rules show under **Due now** with Record (opens the form prefilled, so a changing bill can be adjusted) and Skip (a void entry). Pause stops a rule; resuming continues from that day. Deleting a rule keeps what it recorded.
- **No duplicates**: an occurrence's entry id is a UUID v5 of (rule, date), the database allows one entry per (rule, date), and an occurrence with any entry (recorded, skipped or deleted) is never recorded again. When two offline devices both record the same occurrence, the second push meets a row with no base version; `_apply_mutation` treats it as already applied (same money) and the device takes the server's copy, keeps it deleted if it was deleted elsewhere, and files a conflict only if the amounts differ.
- **Reminders**: `profiles.reminders_enabled` and `reminder_days_before` (0 to 14). `due_reminders()` (service role only) lists remind-me rules due within the lead time or up to a week late, card statements with money owed due within the lead time, and this month's budgets past their alert level or over, excluding anything in `reminder_log`. The `send-reminders` Edge Function sends them with Web Push (VAPID), marks each sent once any device got it, and drops subscriptions the push service reports gone. Subscriptions are saved through `save_push_subscription` / `delete_push_subscription`; the service worker shows the notification and opens the matching screen.

## Reports and exports

Every report is plain data built by `src/domain/report-builder.ts`: summary figures,
an optional chart series and tables, in minor units of the base currency. The Reports
screen draws it, and the exports write the same object, so a file always matches the
screen.

| Report | Period | Built from |
| --- | --- | --- |
| Daily income and spending | Any range (first 366 days) | Category lines per day |
| Monthly summary | A month | Category lines, previous month, balance sheet at month end |
| Annual summary | A year | Monthly totals, categories, previous year |
| Spending by category | Any range | Category lines, subcategories under their main category |
| Account balances | As of the end of the period, never after today | Postings up to that date |
| Credit card utilization | As of | Card balances against `credit_cards.credit_limit`, 12 month ends |
| Savings trend | 12 months ending with a month | Income minus spending, running total |
| Net worth history | 12 months ending with a month | Balance sheet on each month end (today for this month) |

The same rules as the dashboard apply: only category lines are income or spending, so
transfers, card payments and loan principal never count; a card purchase counts once,
when it is made; refunds lower their category; deleted and void entries are ignored;
accounts in another currency are left out and named in a note.

Exports run on the device and work offline:

- **PDF**: jsPDF and jspdf-autotable, loaded only when someone exports. A4, header,
  figures, the chart as vector shapes, tables, page numbers. The built-in fonts cover
  Latin-1, so other characters become "?".
- **Excel**: a hand-written .xlsx (OOXML zipped with fflate): a Summary sheet and one
  sheet per table. Amounts are real numbers with a `#,##0.00` format, dates are Excel
  dates, so the file can be summed and sorted.
- **CSV**: UTF-8 with a byte order mark (Excel opens it correctly), CRLF, one block per
  table, amounts as plain decimals.

Text that a spreadsheet would run as a formula (starting with `=`, `+`, `-`, `@`) is
written with a leading apostrophe in both Excel and CSV. On iPhone the file opens the
share sheet (Save to Files, Mail, WhatsApp); elsewhere it downloads.

## Sync hardening (Phase 8)

Every case in the conflict table above has an automated test, at both ends:
`supabase/tests/database/sync_conflicts.test.sql` runs them against Postgres, the
"two devices" tests in `src/data/sync/__tests__/engine.test.ts` run two device
databases against one server, and `tests/e2e/sync-conflicts.spec.ts` does it with two
browsers.

**Conflicts live on the server.** `sync_open_conflicts()` returns every unresolved
conflict, and each sync replaces the device's list with it, so all devices show the
same conflicts, one resolved elsewhere disappears, and signing out never loses one.

**Resolving.** The Sync Center shows the version showing and the other change side by
side (amount, description, date, category and account) and offers:

| Choice | `resolve_conflict(id, choice, device)` |
| --- | --- |
| Keep showing version | `kept_server`: nothing changes |
| Use the other version / Delete it / Restore with this change | `kept_client`: the stored change is applied on top of the current version |
| Keep both (edited transactions only) | `kept_both`: the other change is added as a new transaction with new ids, without its recurring or import link |

The change goes through `sync_push`, so it is validated, balanced and audited like any
other. Calling it again with the same choice does nothing; a different choice after
one was made is refused. Resolving needs a connection; offline, nothing changes.

**Retry.** A sync that fails on the server side (not a lost connection) is retried
after 5 s, 10 s, 20 s and so on up to 5 minutes, with jitter. Coming back online, opening
the app and each change still start a sync straight away.

**Session ended.** When the refresh token has expired, the badge shows "Sign in
again". That button signs out without wiping the device, so pending changes stay in
the outbox and sync after signing in with the same account. (The plain "Sign out" in
Settings still wipes the device, after warning about unsynced changes.)

**Storage.** The app asks the browser to keep its data (`navigator.storage.persist()`),
and the Sync Center says whether it agreed and how much is stored.

## Release hardening (Phase 9)

**Backup and restore.** `src/features/backup/backup.ts`. One JSON file (`budgetbook-backup`,
version 1) with every account, card and loan detail, category, budget, recurring rule and
transaction with its postings, plus a SHA-256 checksum. Restoring needs an account with no
transactions. Every id is replaced and every reference rewritten; built-in categories and
the equity account are matched to the new account's own (by `system_key`, then kind, name
and parent). Recurring occurrences get the ids their new rule would make, so the rule never
books an occurrence twice. Rows are written in dependency order through `write()`, so the
server validates each one. Receipt photos are not in the file.

**App lock.** `src/features/lock`. Per device, in the Dexie meta key `app_lock`, never synced:
PBKDF2-SHA256 hash (210,000 iterations, 16-byte salt), lock timing, failed attempts and the
passkey id. `LockGate` renders the lock screen instead of the app, so nothing shows behind it.
Five wrong PINs set `requirePassword`, sign out on this device only (outbox kept) and open
the sign-in page; a password sign-in clears the flag. Face ID / Touch ID is a platform
passkey with user verification required; an unlock counts only when the authenticator's
"user verified" flag is set. WebAuthn needs a domain, so the e2e test runs on `localhost`.

**CSV import.** `src/features/import`. Parsed on the device (RFC 4180, comma, semicolon, tab
or pipe, at most 2 MB and 5,000 rows). Column mapping is guessed from the headings and
remembered per account and heading set. Amounts are read into minor units without floating
point, signed from the account's side (money in positive). Each row becomes the entry kind
the person picks, built by `buildPostings` and checked by `validateEntry`, so transfers and
card payments never count as income or spending. Duplicates:

- `import_hash` = SHA-256 of account, date, amount, normalised description and how many
  identical rows came before in the file. A matching live entry means "Already imported";
  the server's unique index on `(user_id, import_hash)` refuses a second copy from any device.
- An entry already on the account with the same amount within 3 days, not from this
  account's own earlier imports, is a "Possible duplicate" and left unticked. This catches
  hand-typed entries and the card payment that came in with the bank statement.

The `import_batches` row is written first; undo deletes the batch's entries and marks it
`undone`.
