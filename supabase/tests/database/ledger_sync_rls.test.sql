-- Database tests: ledger rules, sync API, RLS isolation.
-- Run with:  pnpm db:test   (supabase test db)
begin;
create extension if not exists pgtap with schema extensions;
set search_path = public, extensions;

select plan(46);

-- ---------------------------------------------------------------------------
-- Fixtures: two users. The signup trigger creates profile, equity account, categories.
-- ---------------------------------------------------------------------------
insert into auth.users (id, email, aud, role, instance_id)
values
  ('aaaaaaaa-0000-4000-8000-000000000001', 'a@test.local', 'authenticated', 'authenticated', '00000000-0000-0000-0000-000000000000'),
  ('bbbbbbbb-0000-4000-8000-000000000002', 'b@test.local', 'authenticated', 'authenticated', '00000000-0000-0000-0000-000000000000');

select is((select count(*)::int from profiles where id = 'aaaaaaaa-0000-4000-8000-000000000001'), 1, 'signup creates a profile');
select is((select count(*)::int from categories where user_id = 'aaaaaaaa-0000-4000-8000-000000000001'), 28, 'signup creates 28 default categories');
select is((select count(*)::int from accounts where user_id = 'aaaaaaaa-0000-4000-8000-000000000001' and kind = 'equity'), 1, 'signup creates the opening balance equity account');

select id as equity from accounts where user_id = 'aaaaaaaa-0000-4000-8000-000000000001' and kind = 'equity' \gset
select id as food from categories where user_id = 'aaaaaaaa-0000-4000-8000-000000000001' and name = 'Food' \gset
select id as grocery from categories where user_id = 'aaaaaaaa-0000-4000-8000-000000000001' and name = 'Grocery' \gset
select id as salary from categories where user_id = 'aaaaaaaa-0000-4000-8000-000000000001' and name = 'Salary' \gset
select id as b_food from categories where user_id = 'bbbbbbbb-0000-4000-8000-000000000002' and name = 'Food' \gset

-- Act as user A
select set_config('request.jwt.claims', '{"sub":"aaaaaaaa-0000-4000-8000-000000000001","role":"authenticated"}', true);
set local role authenticated;

-- ---------------------------------------------------------------------------
-- Direct writes are blocked; only the sync API writes.
-- ---------------------------------------------------------------------------
select throws_ok(
  $$ insert into accounts (id, user_id, kind, name) values ('a1000000-0000-4000-8000-0000000000ff', 'aaaaaaaa-0000-4000-8000-000000000001', 'cash', 'x') $$,
  '42501', null, 'clients cannot insert into tables directly');

-- ---------------------------------------------------------------------------
-- Create accounts through sync_push
-- ---------------------------------------------------------------------------
select is(
  (select jsonb_agg(r ->> 'status') from jsonb_array_elements(sync_push('dddddddd-0000-4000-8000-000000000001', $j$[
    {"mutation_id":"11111111-0000-4000-8000-000000000001","entity":"accounts","op":"upsert","id":"a1000000-0000-4000-8000-000000000001",
     "data":{"kind":"bank","name":"Meezan Current","institution_name":"Meezan Bank","number_last4":"1234"}},
    {"mutation_id":"11111111-0000-4000-8000-000000000002","entity":"accounts","op":"upsert","id":"a1000000-0000-4000-8000-000000000002",
     "data":{"kind":"cash","name":"Wallet"}},
    {"mutation_id":"11111111-0000-4000-8000-000000000003","entity":"accounts","op":"upsert","id":"a1000000-0000-4000-8000-000000000003",
     "data":{"kind":"credit_card","name":"HBL Visa"}},
    {"mutation_id":"11111111-0000-4000-8000-000000000004","entity":"credit_card_details","op":"upsert","id":"a1000000-0000-4000-8000-000000000003",
     "data":{"card_name":"HBL Platinum","network":"visa","credit_limit":50000000,"statement_day":20,"due_days_after_statement":20,"last4":"9876"}},
    {"mutation_id":"11111111-0000-4000-8000-000000000005","entity":"accounts","op":"upsert","id":"a1000000-0000-4000-8000-000000000004",
     "data":{"kind":"loan_payable","name":"Loan from Ali"}},
    {"mutation_id":"11111111-0000-4000-8000-000000000006","entity":"accounts","op":"upsert","id":"a1000000-0000-4000-8000-000000000005",
     "data":{"kind":"equity","name":"sneaky equity"}}
  ]$j$::jsonb)) r),
  '["applied","applied","applied","applied","applied","rejected"]'::jsonb,
  'accounts are created; a client cannot create a system equity account');

select is((select number_last4 from accounts where id = 'a1000000-0000-4000-8000-000000000001'), '1234', 'only the last 4 digits are stored');

-- ---------------------------------------------------------------------------
-- Entries: every type posts correctly
-- ---------------------------------------------------------------------------
select is(
  (select jsonb_agg(r ->> 'status') from jsonb_array_elements(sync_push('dddddddd-0000-4000-8000-000000000001', format($j$[
    {"mutation_id":"22222222-0000-4000-8000-000000000001","entity":"journal_entries","op":"upsert","id":"e1000000-0000-4000-8000-000000000001",
     "data":{"type":"opening_balance","occurred_on":"2026-11-01","postings":[
       {"id":"f1000000-0000-4000-8000-000000000001","account_id":"a1000000-0000-4000-8000-000000000001","amount":10000000,"currency":"PKR"},
       {"id":"f1000000-0000-4000-8000-000000000002","account_id":"%1$s","amount":-10000000,"currency":"PKR"}]}},
    {"mutation_id":"22222222-0000-4000-8000-000000000002","entity":"journal_entries","op":"upsert","id":"e1000000-0000-4000-8000-000000000002",
     "data":{"type":"income","occurred_on":"2026-11-01","description":"November salary","postings":[
       {"id":"f1000000-0000-4000-8000-000000000003","account_id":"a1000000-0000-4000-8000-000000000001","amount":15000000,"currency":"PKR"},
       {"id":"f1000000-0000-4000-8000-000000000004","category_id":"%2$s","amount":-15000000,"currency":"PKR"}]}},
    {"mutation_id":"22222222-0000-4000-8000-000000000003","entity":"journal_entries","op":"upsert","id":"e1000000-0000-4000-8000-000000000003",
     "data":{"type":"expense","occurred_on":"2026-11-03","postings":[
       {"id":"f1000000-0000-4000-8000-000000000005","account_id":"a1000000-0000-4000-8000-000000000001","amount":-300000,"currency":"PKR"},
       {"id":"f1000000-0000-4000-8000-000000000006","category_id":"%3$s","amount":200000,"currency":"PKR"},
       {"id":"f1000000-0000-4000-8000-000000000007","category_id":"%4$s","amount":100000,"currency":"PKR"}]}},
    {"mutation_id":"22222222-0000-4000-8000-000000000004","entity":"journal_entries","op":"upsert","id":"e1000000-0000-4000-8000-000000000004",
     "data":{"type":"transfer","occurred_on":"2026-11-04","postings":[
       {"id":"f1000000-0000-4000-8000-000000000008","account_id":"a1000000-0000-4000-8000-000000000001","amount":-2000000,"currency":"PKR"},
       {"id":"f1000000-0000-4000-8000-000000000009","account_id":"a1000000-0000-4000-8000-000000000002","amount":2000000,"currency":"PKR"}]}},
    {"mutation_id":"22222222-0000-4000-8000-000000000005","entity":"journal_entries","op":"upsert","id":"e1000000-0000-4000-8000-000000000005",
     "data":{"type":"card_purchase","occurred_on":"2026-11-05","postings":[
       {"id":"f1000000-0000-4000-8000-000000000010","account_id":"a1000000-0000-4000-8000-000000000003","amount":-1250000,"currency":"PKR"},
       {"id":"f1000000-0000-4000-8000-000000000011","category_id":"%3$s","amount":1250000,"currency":"PKR"}]}},
    {"mutation_id":"22222222-0000-4000-8000-000000000006","entity":"journal_entries","op":"upsert","id":"e1000000-0000-4000-8000-000000000006",
     "data":{"type":"card_payment","occurred_on":"2026-11-25","postings":[
       {"id":"f1000000-0000-4000-8000-000000000012","account_id":"a1000000-0000-4000-8000-000000000001","amount":-1000000,"currency":"PKR"},
       {"id":"f1000000-0000-4000-8000-000000000013","account_id":"a1000000-0000-4000-8000-000000000003","amount":1000000,"currency":"PKR"}]}},
    {"mutation_id":"22222222-0000-4000-8000-000000000007","entity":"journal_entries","op":"upsert","id":"e1000000-0000-4000-8000-000000000007",
     "data":{"type":"loan_borrow","occurred_on":"2026-11-06","postings":[
       {"id":"f1000000-0000-4000-8000-000000000014","account_id":"a1000000-0000-4000-8000-000000000002","amount":5000000,"currency":"PKR"},
       {"id":"f1000000-0000-4000-8000-000000000015","account_id":"a1000000-0000-4000-8000-000000000004","amount":-5000000,"currency":"PKR"}]}}
  ]$j$, :'equity', :'salary', :'food', :'grocery')::jsonb)) r),
  '["applied","applied","applied","applied","applied","applied","applied"]'::jsonb,
  'opening balance, income, split expense, transfer, card purchase, card payment and loan are all accepted');

-- Balances are derived from postings. Bank: 100,000 + 150,000 - 3,000 - 20,000 - 10,000 = 217,000.00
select is((select balance from v_account_balances where account_id = 'a1000000-0000-4000-8000-000000000001'), 21700000::bigint, 'bank balance is derived correctly');
-- Cash: 20,000 transfer + 50,000 borrowed
select is((select balance from v_account_balances where account_id = 'a1000000-0000-4000-8000-000000000002'), 7000000::bigint, 'cash balance includes transfer and borrowed money');
-- Card: purchase 12,500 - payment 10,000 = 2,500 outstanding
select is((select outstanding from v_account_balances where account_id = 'a1000000-0000-4000-8000-000000000003'), 250000::bigint, 'card outstanding = purchases - payments');
select is((select available_credit from v_account_balances where account_id = 'a1000000-0000-4000-8000-000000000003'), 49750000::bigint, 'available credit = limit - outstanding');
select is((select outstanding from v_account_balances where account_id = 'a1000000-0000-4000-8000-000000000004'), 5000000::bigint, 'borrowed money is a liability');

-- Income and expense come only from category postings.
select is((select sum(total)::bigint from v_monthly_category_totals where kind = 'income' and month = '2026-11-01'), 15000000::bigint,
  'monthly income = salary only (opening balance, transfer and loan are not income)');
select is((select sum(total)::bigint from v_monthly_category_totals where kind = 'expense' and month = '2026-11-01'), 1550000::bigint,
  'monthly expense = 3,000 split + 12,500 card purchase; the card payment is not a second expense');
select is((select total from v_monthly_category_totals where category_id = :'food' and month = '2026-11-01'), 1450000::bigint,
  'card purchase counts once in its category');

-- ---------------------------------------------------------------------------
-- Ledger rules reject bad entries
-- ---------------------------------------------------------------------------
select is(
  (select r ->> 'status' from jsonb_array_elements(sync_push('dddddddd-0000-4000-8000-000000000001', format($j$[
    {"mutation_id":"33333333-0000-4000-8000-000000000001","entity":"journal_entries","op":"upsert","id":"e1000000-0000-4000-8000-000000000101",
     "data":{"type":"expense","occurred_on":"2026-11-07","postings":[
       {"id":"f1000000-0000-4000-8000-000000000101","account_id":"a1000000-0000-4000-8000-000000000001","amount":-500,"currency":"PKR"},
       {"id":"f1000000-0000-4000-8000-000000000102","category_id":"%1$s","amount":400,"currency":"PKR"}]}}]$j$, :'food')::jsonb)) r),
  'rejected', 'an unbalanced entry is rejected');

select is(
  (select r ->> 'status' from jsonb_array_elements(sync_push('dddddddd-0000-4000-8000-000000000001', format($j$[
    {"mutation_id":"33333333-0000-4000-8000-000000000002","entity":"journal_entries","op":"upsert","id":"e1000000-0000-4000-8000-000000000102",
     "data":{"type":"transfer","occurred_on":"2026-11-07","postings":[
       {"id":"f1000000-0000-4000-8000-000000000103","account_id":"a1000000-0000-4000-8000-000000000001","amount":-500,"currency":"PKR"},
       {"id":"f1000000-0000-4000-8000-000000000104","category_id":"%1$s","amount":500,"currency":"PKR"}]}}]$j$, :'food')::jsonb)) r),
  'rejected', 'a transfer cannot touch an expense category');

select is(
  (select r ->> 'status' from jsonb_array_elements(sync_push('dddddddd-0000-4000-8000-000000000001', format($j$[
    {"mutation_id":"33333333-0000-4000-8000-000000000003","entity":"journal_entries","op":"upsert","id":"e1000000-0000-4000-8000-000000000103",
     "data":{"type":"card_payment","occurred_on":"2026-11-07","postings":[
       {"id":"f1000000-0000-4000-8000-000000000105","account_id":"a1000000-0000-4000-8000-000000000001","amount":-500,"currency":"PKR"},
       {"id":"f1000000-0000-4000-8000-000000000106","category_id":"%1$s","amount":500,"currency":"PKR"}]}}]$j$, :'food')::jsonb)) r),
  'rejected', 'a card payment cannot be booked as an expense');

select is(
  (select r ->> 'status' from jsonb_array_elements(sync_push('dddddddd-0000-4000-8000-000000000001', format($j$[
    {"mutation_id":"33333333-0000-4000-8000-000000000004","entity":"journal_entries","op":"upsert","id":"e1000000-0000-4000-8000-000000000104",
     "data":{"type":"expense","occurred_on":"2026-11-07","postings":[
       {"id":"f1000000-0000-4000-8000-000000000107","account_id":"a1000000-0000-4000-8000-000000000003","amount":-500,"currency":"PKR"},
       {"id":"f1000000-0000-4000-8000-000000000108","category_id":"%1$s","amount":500,"currency":"PKR"}]}}]$j$, :'food')::jsonb)) r),
  'rejected', 'a plain expense cannot be paid from a credit card (that is a card purchase)');

select is(
  (select r ->> 'status' from jsonb_array_elements(sync_push('dddddddd-0000-4000-8000-000000000001', $j$[
    {"mutation_id":"33333333-0000-4000-8000-000000000005","entity":"journal_entries","op":"upsert","id":"e1000000-0000-4000-8000-000000000105",
     "data":{"type":"transfer","occurred_on":"2026-11-07","postings":[
       {"id":"f1000000-0000-4000-8000-000000000109","account_id":"a1000000-0000-4000-8000-000000000001","amount":-500,"currency":"USD"},
       {"id":"f1000000-0000-4000-8000-000000000110","account_id":"a1000000-0000-4000-8000-000000000002","amount":500,"currency":"USD"}]}}]$j$::jsonb)) r),
  'rejected', 'posting currency must match the account currency');

select is((select count(*)::int from journal_entries where id::text like 'e1000000-0000-4000-8000-0000000001%'), 0,
  'rejected entries leave no rows behind');

-- A rejected mutation does not roll back the good ones in the same batch.
select is(
  (select jsonb_agg(r ->> 'status') from jsonb_array_elements(sync_push('dddddddd-0000-4000-8000-000000000001', format($j$[
    {"mutation_id":"33333333-0000-4000-8000-000000000006","entity":"journal_entries","op":"upsert","id":"e1000000-0000-4000-8000-000000000106",
     "data":{"type":"expense","occurred_on":"2026-11-08","postings":[
       {"id":"f1000000-0000-4000-8000-000000000111","account_id":"a1000000-0000-4000-8000-000000000002","amount":-1,"currency":"PKR"},
       {"id":"f1000000-0000-4000-8000-000000000112","category_id":"%1$s","amount":2,"currency":"PKR"}]}},
    {"mutation_id":"33333333-0000-4000-8000-000000000007","entity":"journal_entries","op":"upsert","id":"e1000000-0000-4000-8000-000000000107",
     "data":{"type":"expense","occurred_on":"2026-11-08","description":"Tea","postings":[
       {"id":"f1000000-0000-4000-8000-000000000113","account_id":"a1000000-0000-4000-8000-000000000002","amount":-15000,"currency":"PKR"},
       {"id":"f1000000-0000-4000-8000-000000000114","category_id":"%1$s","amount":15000,"currency":"PKR"}]}}]$j$, :'food')::jsonb)) r),
  '["rejected","applied"]'::jsonb, 'one bad mutation does not block the rest of the batch');

-- ---------------------------------------------------------------------------
-- Idempotency
-- ---------------------------------------------------------------------------
select is(
  (select r ->> 'replayed' from jsonb_array_elements(sync_push('dddddddd-0000-4000-8000-000000000001', format($j$[
    {"mutation_id":"33333333-0000-4000-8000-000000000007","entity":"journal_entries","op":"upsert","id":"e1000000-0000-4000-8000-000000000107",
     "data":{"type":"expense","occurred_on":"2026-11-08","description":"Tea","postings":[
       {"id":"f1000000-0000-4000-8000-000000000113","account_id":"a1000000-0000-4000-8000-000000000002","amount":-15000,"currency":"PKR"},
       {"id":"f1000000-0000-4000-8000-000000000114","category_id":"%1$s","amount":15000,"currency":"PKR"}]}}]$j$, :'food')::jsonb)) r),
  'true', 'retrying a mutation returns the stored result');
select is((select version from journal_entries where id = 'e1000000-0000-4000-8000-000000000107'), 1, 'a retried mutation is not applied twice');

-- ---------------------------------------------------------------------------
-- Edits and conflicts
-- ---------------------------------------------------------------------------
-- Clean edit from the current version: amount changes from 150.00 to 180.00
select is(
  (select r ->> 'status' from jsonb_array_elements(sync_push('dddddddd-0000-4000-8000-000000000001', format($j$[
    {"mutation_id":"44444444-0000-4000-8000-000000000001","entity":"journal_entries","op":"upsert","id":"e1000000-0000-4000-8000-000000000107","base_version":1,
     "data":{"type":"expense","occurred_on":"2026-11-08","description":"Tea and biscuits","postings":[
       {"id":"f1000000-0000-4000-8000-000000000115","account_id":"a1000000-0000-4000-8000-000000000002","amount":-18000,"currency":"PKR"},
       {"id":"f1000000-0000-4000-8000-000000000116","category_id":"%1$s","amount":18000,"currency":"PKR"}]}}]$j$, :'food')::jsonb)) r),
  'applied', 'an edit based on the current version is applied');
select is((select balance from v_account_balances where account_id = 'a1000000-0000-4000-8000-000000000002'), 6982000::bigint,
  'editing an entry replaces its postings and the balance follows');

-- A second device edits the amount from the old version 1: financial conflict, server keeps its version.
select is(
  (select r ->> 'status' from jsonb_array_elements(sync_push('dddddddd-0000-4000-8000-000000000002', format($j$[
    {"mutation_id":"44444444-0000-4000-8000-000000000002","entity":"journal_entries","op":"upsert","id":"e1000000-0000-4000-8000-000000000107","base_version":1,
     "changed":["postings"],
     "data":{"type":"expense","occurred_on":"2026-11-08","postings":[
       {"id":"f1000000-0000-4000-8000-000000000117","account_id":"a1000000-0000-4000-8000-000000000002","amount":-99900,"currency":"PKR"},
       {"id":"f1000000-0000-4000-8000-000000000118","category_id":"%1$s","amount":99900,"currency":"PKR"}]}}]$j$, :'food')::jsonb)) r),
  'conflict', 'a stale edit to the amount is a conflict, not an overwrite');
select is((select balance from v_account_balances where account_id = 'a1000000-0000-4000-8000-000000000002'), 6982000::bigint,
  'the conflicting edit did not change any balance');
select is((select count(*)::int from sync_conflicts where entity_id = 'e1000000-0000-4000-8000-000000000107' and resolved_at is null), 1,
  'the losing version is kept for the person to review');

-- A stale edit that only touches notes is merged.
select is(
  (select r ->> 'status' from jsonb_array_elements(sync_push('dddddddd-0000-4000-8000-000000000002', $j$[
    {"mutation_id":"44444444-0000-4000-8000-000000000003","entity":"journal_entries","op":"upsert","id":"e1000000-0000-4000-8000-000000000107","base_version":1,
     "changed":["notes"],"data":{"notes":"with Ahmed"}}]$j$::jsonb)) r),
  'applied', 'a stale edit to notes only is merged');
select is((select notes || ' / ' || description from journal_entries where id = 'e1000000-0000-4000-8000-000000000107'), 'with Ahmed / Tea and biscuits',
  'field merge keeps both devices'' changes');

-- Delete is a tombstone, and balances drop it.
select is(
  (select r ->> 'status' from jsonb_array_elements(sync_push('dddddddd-0000-4000-8000-000000000001', $j$[
    {"mutation_id":"44444444-0000-4000-8000-000000000004","entity":"journal_entries","op":"delete","id":"e1000000-0000-4000-8000-000000000107","base_version":3}]$j$::jsonb)) r),
  'applied', 'delete with the current version is applied');
select is((select balance from v_account_balances where account_id = 'a1000000-0000-4000-8000-000000000002'), 7000000::bigint,
  'a deleted entry no longer counts');
select isnt((select deleted_at from journal_entries where id = 'e1000000-0000-4000-8000-000000000107'), null,
  'the deleted entry is kept as a tombstone for sync and history');

-- ---------------------------------------------------------------------------
-- Recurring: no duplicate occurrence even with two different ids
-- ---------------------------------------------------------------------------
select is(
  (select jsonb_agg(r ->> 'status') from jsonb_array_elements(sync_push('dddddddd-0000-4000-8000-000000000001', format($j$[
    {"mutation_id":"55555555-0000-4000-8000-000000000001","entity":"recurring_rules","op":"upsert","id":"c1000000-0000-4000-8000-000000000001",
     "data":{"description":"Salary","freq":"monthly","start_date":"2026-11-01","mode":"auto","template":{"type":"income"}}},
    {"mutation_id":"55555555-0000-4000-8000-000000000002","entity":"journal_entries","op":"upsert","id":"e1000000-0000-4000-8000-000000000201",
     "data":{"type":"income","occurred_on":"2026-12-01","recurring_rule_id":"c1000000-0000-4000-8000-000000000001","recurrence_date":"2026-12-01","postings":[
       {"id":"f1000000-0000-4000-8000-000000000201","account_id":"a1000000-0000-4000-8000-000000000001","amount":100,"currency":"PKR"},
       {"id":"f1000000-0000-4000-8000-000000000202","category_id":"%1$s","amount":-100,"currency":"PKR"}]}},
    {"mutation_id":"55555555-0000-4000-8000-000000000003","entity":"journal_entries","op":"upsert","id":"e1000000-0000-4000-8000-000000000202",
     "data":{"type":"income","occurred_on":"2026-12-01","recurring_rule_id":"c1000000-0000-4000-8000-000000000001","recurrence_date":"2026-12-01","postings":[
       {"id":"f1000000-0000-4000-8000-000000000203","account_id":"a1000000-0000-4000-8000-000000000001","amount":100,"currency":"PKR"},
       {"id":"f1000000-0000-4000-8000-000000000204","category_id":"%1$s","amount":-100,"currency":"PKR"}]}}]$j$, :'salary')::jsonb)) r),
  '["applied","applied","rejected"]'::jsonb, 'a recurring occurrence can exist only once');

-- ---------------------------------------------------------------------------
-- Pull
-- ---------------------------------------------------------------------------
select ok((sync_pull('dddddddd-0000-4000-8000-000000000003', 0, 1000) -> 'changes') @> '[{"entity":"journal_entries"}]'::jsonb,
  'pull returns entries');
select is((select count(*)::int from jsonb_array_elements(sync_pull('dddddddd-0000-4000-8000-000000000003', 0, 5) -> 'changes')), 5,
  'pull pages by limit');
select is((sync_pull('dddddddd-0000-4000-8000-000000000003', 0, 5) ->> 'has_more'), 'true', 'pull reports more pages');
select is(
  (select count(*)::int from jsonb_array_elements(sync_pull('dddddddd-0000-4000-8000-000000000003', 0, 1000) -> 'changes') c
    where c -> 'row' ->> 'user_id' <> 'aaaaaaaa-0000-4000-8000-000000000001'),
  0, 'pull never returns another user''s rows');

-- ---------------------------------------------------------------------------
-- RLS isolation: user B
-- ---------------------------------------------------------------------------
select set_config('request.jwt.claims', '{"sub":"bbbbbbbb-0000-4000-8000-000000000002","role":"authenticated"}', true);

select is((select count(*)::int from accounts where user_id = 'aaaaaaaa-0000-4000-8000-000000000001'), 0, 'user B cannot see user A''s accounts');
select is((select count(*)::int from journal_entries), 0, 'user B sees no entries');
select is((select count(*)::int from v_account_balances where account_id = 'a1000000-0000-4000-8000-000000000001'), 0, 'views obey RLS');

select is(
  (select r ->> 'status' from jsonb_array_elements(sync_push('dddddddd-0000-4000-8000-0000000000b1', $j$[
    {"mutation_id":"66666666-0000-4000-8000-000000000001","entity":"accounts","op":"upsert","id":"a1000000-0000-4000-8000-000000000001","base_version":1,
     "data":{"name":"hacked"}}]$j$::jsonb)) r),
  'rejected', 'user B cannot edit user A''s account by guessing its id');

select is(
  (select r ->> 'status' from jsonb_array_elements(sync_push('dddddddd-0000-4000-8000-0000000000b1', format($j$[
    {"mutation_id":"66666666-0000-4000-8000-000000000002","entity":"journal_entries","op":"upsert","id":"e2000000-0000-4000-8000-000000000001",
     "data":{"type":"expense","occurred_on":"2026-11-08","postings":[
       {"id":"f2000000-0000-4000-8000-000000000001","account_id":"a1000000-0000-4000-8000-000000000001","amount":-100,"currency":"PKR"},
       {"id":"f2000000-0000-4000-8000-000000000002","category_id":"%1$s","amount":100,"currency":"PKR"}]}}]$j$, :'b_food')::jsonb)) r),
  'rejected', 'user B cannot post against user A''s account');

reset role;
select is((select name from accounts where id = 'a1000000-0000-4000-8000-000000000001'), 'Meezan Current', 'user A''s account is unchanged');

-- Anonymous callers cannot use the sync API.
set local role anon;
select throws_ok($$ select sync_pull('dddddddd-0000-4000-8000-000000000001', 0, 10) $$, '42501', null, 'anon cannot call sync_pull');
reset role;

select * from finish();
rollback;
