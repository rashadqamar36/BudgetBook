-- Database tests for Phase 6: recurring occurrences written once, push
-- subscriptions, reminder settings and due reminders.
-- Run with:  pnpm db:test   (supabase test db)
begin;
create extension if not exists pgtap with schema extensions;
set search_path = public, extensions;

select plan(22);

insert into auth.users (id, email, aud, role, instance_id)
values
  ('aaaaaaaa-0000-4000-8000-000000000001', 'a@test.local', 'authenticated', 'authenticated', '00000000-0000-0000-0000-000000000000'),
  ('bbbbbbbb-0000-4000-8000-000000000002', 'b@test.local', 'authenticated', 'authenticated', '00000000-0000-0000-0000-000000000000');

select id as food from categories where user_id = 'aaaaaaaa-0000-4000-8000-000000000001' and name = 'Food' \gset
select id as fuel from categories where user_id = 'aaaaaaaa-0000-4000-8000-000000000001' and name = 'Fuel' \gset

select set_config('request.jwt.claims', '{"sub":"aaaaaaaa-0000-4000-8000-000000000001","role":"authenticated"}', true);
set local role authenticated;

-- An account, a "remind me" rule, a budget, from device 1
select is(
  (select jsonb_agg(r ->> 'status') from jsonb_array_elements(sync_push('dddddddd-0000-4000-8000-000000000001', format($j$[
    {"mutation_id":"61000000-0000-4000-8000-000000000001","entity":"accounts","op":"upsert","id":"a6000000-0000-4000-8000-000000000001",
     "data":{"kind":"bank","name":"Meezan Current"}},
    {"mutation_id":"61000000-0000-4000-8000-000000000002","entity":"recurring_rules","op":"upsert","id":"c6000000-0000-4000-8000-000000000001",
     "data":{"description":"Internet","freq":"monthly","interval_count":1,"by_month_day":11,"start_date":"2026-10-11","mode":"remind","next_due_on":"2026-11-11",
             "template":{"type":"expense","postings":[{"account_id":"a6000000-0000-4000-8000-000000000001","amount":-450000,"currency":"PKR"},{"category_id":"%1$s","amount":450000,"currency":"PKR"}]}}},
    {"mutation_id":"61000000-0000-4000-8000-000000000003","entity":"budgets","op":"upsert","id":"b6000000-0000-4000-8000-000000000001",
     "data":{"category_id":"%1$s","month":"2026-11-01","amount":1000000,"alert_at_pct":80}},
    {"mutation_id":"61000000-0000-4000-8000-000000000004","entity":"profiles","op":"upsert","id":"aaaaaaaa-0000-4000-8000-000000000001",
     "data":{"reminder_days_before":3}},
    {"mutation_id":"61000000-0000-4000-8000-000000000005","entity":"categories","op":"upsert","id":"ca600000-0000-4000-8000-000000000001",
     "data":{"kind":"expense","name":"Eating out","parent_id":"%1$s"}},
    {"mutation_id":"61000000-0000-4000-8000-000000000006","entity":"accounts","op":"upsert","id":"a6000000-0000-4000-8000-000000000002",
     "data":{"kind":"credit_card","name":"HBL Visa"}},
    {"mutation_id":"61000000-0000-4000-8000-000000000007","entity":"credit_card_details","op":"upsert","id":"a6000000-0000-4000-8000-000000000002",
     "data":{"credit_limit":50000000,"statement_day":1,"due_days_after_statement":10}},
    {"mutation_id":"61000000-0000-4000-8000-000000000008","entity":"journal_entries","op":"upsert","id":"e6000000-0000-4000-8000-000000000009",
     "data":{"type":"card_purchase","occurred_on":"2026-10-20",
             "postings":[{"id":"f6000000-0000-4000-8000-000000000091","account_id":"a6000000-0000-4000-8000-000000000002","amount":-500000,"currency":"PKR"},
                         {"id":"f6000000-0000-4000-8000-000000000092","category_id":"%2$s","amount":500000,"currency":"PKR"}]}}
  ]$j$, :'food', :'fuel')::jsonb)) r),
  '["applied","applied","applied","applied","applied","applied","applied","applied"]'::jsonb,
  'account, rule, budget, reminder settings, a subcategory and a card sync');

-- Device 1 records October's occurrence
select is(
  (select r ->> 'status' from jsonb_array_elements(sync_push('dddddddd-0000-4000-8000-000000000001', format($j$[
    {"mutation_id":"61000000-0000-4000-8000-000000000010","entity":"journal_entries","op":"upsert","id":"e6000000-0000-4000-8000-000000000001",
     "data":{"type":"expense","occurred_on":"2026-10-11","recurring_rule_id":"c6000000-0000-4000-8000-000000000001","recurrence_date":"2026-10-11","description":"Internet",
             "postings":[{"id":"f6000000-0000-4000-8000-000000000001","account_id":"a6000000-0000-4000-8000-000000000001","amount":-450000,"currency":"PKR"},
                         {"id":"f6000000-0000-4000-8000-000000000002","category_id":"%1$s","amount":450000,"currency":"PKR"}]}}]$j$, :'food')::jsonb)) r),
  'applied', 'device 1 records an occurrence');

-- Device 2 was offline and generated the same occurrence (same id, its own posting ids)
select is(
  (select r - 'mutation_id' - 'id' - 'entity' - 'version' - 'change_seq' from jsonb_array_elements(sync_push('dddddddd-0000-4000-8000-000000000002', format($j$[
    {"mutation_id":"62000000-0000-4000-8000-000000000010","entity":"journal_entries","op":"upsert","id":"e6000000-0000-4000-8000-000000000001","base_version":null,
     "data":{"type":"expense","occurred_on":"2026-10-11","recurring_rule_id":"c6000000-0000-4000-8000-000000000001","recurrence_date":"2026-10-11","description":"Internet bill",
             "postings":[{"id":"f6200000-0000-4000-8000-000000000001","account_id":"a6000000-0000-4000-8000-000000000001","amount":-450000,"currency":"PKR"},
                         {"id":"f6200000-0000-4000-8000-000000000002","category_id":"%1$s","amount":450000,"currency":"PKR"}]}}]$j$, :'food')::jsonb)) r),
  '{"status":"applied","note":"occurrence already recorded","restore":true}'::jsonb,
  'the same occurrence from a second device is not a duplicate and not a conflict');

select is((select count(*)::int from journal_entries where recurring_rule_id = 'c6000000-0000-4000-8000-000000000001'), 1, 'one entry for the occurrence');
select is((select count(*)::int from postings where entry_id = 'e6000000-0000-4000-8000-000000000001'), 2, 'its postings are not doubled');
select is((select description from journal_entries where id = 'e6000000-0000-4000-8000-000000000001'), 'Internet', 'the first copy is kept');
select is((select count(*)::int from sync_conflicts), 0, 'no conflict was filed');

-- Device 2 generated it with a different amount (the rule was edited there): a real conflict
select is(
  (select r ->> 'status' from jsonb_array_elements(sync_push('dddddddd-0000-4000-8000-000000000002', format($j$[
    {"mutation_id":"62000000-0000-4000-8000-000000000011","entity":"journal_entries","op":"upsert","id":"e6000000-0000-4000-8000-000000000001","base_version":null,
     "data":{"type":"expense","occurred_on":"2026-10-11","recurring_rule_id":"c6000000-0000-4000-8000-000000000001","recurrence_date":"2026-10-11",
             "postings":[{"id":"f6200000-0000-4000-8000-000000000003","account_id":"a6000000-0000-4000-8000-000000000001","amount":-500000,"currency":"PKR"},
                         {"id":"f6200000-0000-4000-8000-000000000004","category_id":"%1$s","amount":500000,"currency":"PKR"}]}}]$j$, :'food')::jsonb)) r),
  'conflict', 'a different amount for the same occurrence goes to the Sync Center');
select is((select sum(amount)::bigint from postings where entry_id = 'e6000000-0000-4000-8000-000000000001' and amount > 0), 450000::bigint, 'the server copy is unchanged');

-- Device 1 deletes the occurrence; device 2 then sends its generated copy
select is(
  (select r ->> 'status' from jsonb_array_elements(sync_push('dddddddd-0000-4000-8000-000000000001', $j$[
    {"mutation_id":"61000000-0000-4000-8000-000000000012","entity":"journal_entries","op":"delete","id":"e6000000-0000-4000-8000-000000000001","base_version":1}]$j$::jsonb)) r),
  'applied', 'device 1 deletes the occurrence');
select is(
  (select r ->> 'note' from jsonb_array_elements(sync_push('dddddddd-0000-4000-8000-000000000002', format($j$[
    {"mutation_id":"62000000-0000-4000-8000-000000000013","entity":"journal_entries","op":"upsert","id":"e6000000-0000-4000-8000-000000000001","base_version":null,
     "data":{"type":"expense","occurred_on":"2026-10-11","recurring_rule_id":"c6000000-0000-4000-8000-000000000001","recurrence_date":"2026-10-11",
             "postings":[{"id":"f6200000-0000-4000-8000-000000000005","account_id":"a6000000-0000-4000-8000-000000000001","amount":-450000,"currency":"PKR"},
                         {"id":"f6200000-0000-4000-8000-000000000006","category_id":"%1$s","amount":450000,"currency":"PKR"}]}}]$j$, :'food')::jsonb)) r),
  'occurrence deleted elsewhere', 'a generated copy does not bring back a deleted occurrence');
select isnt((select deleted_at from journal_entries where id = 'e6000000-0000-4000-8000-000000000001'), null, 'it stays deleted');

-- Spending this month: 9,000 on Eating out (under Food) counts against the Food budget
select is(
  (select r ->> 'status' from jsonb_array_elements(sync_push('dddddddd-0000-4000-8000-000000000001', format($j$[
    {"mutation_id":"61000000-0000-4000-8000-000000000020","entity":"journal_entries","op":"upsert","id":"e6000000-0000-4000-8000-000000000002",
     "data":{"type":"expense","occurred_on":"2026-11-05",
             "postings":[{"id":"f6000000-0000-4000-8000-000000000021","account_id":"a6000000-0000-4000-8000-000000000001","amount":-900000,"currency":"PKR"},
                         {"id":"f6000000-0000-4000-8000-000000000022","category_id":"ca600000-0000-4000-8000-000000000001","amount":900000,"currency":"PKR"}]}}]$j$, :'food')::jsonb)) r),
  'applied', 'spending under Food this month');

-- Push subscriptions
select lives_ok($$ select save_push_subscription('https://push.example.test/abc', 'BPublicKey', 'authSecret', 'dddddddd-0000-4000-8000-000000000001') $$, 'a person saves a push subscription');
select throws_ok($$ select save_push_subscription('http://insecure.test/abc', 'k', 'a') $$, '22023', null, 'push endpoints must be https');
select is((select count(*)::int from push_subscriptions), 1, 'the owner sees their subscription');
select throws_ok($$ select * from due_reminders() $$, '42501', null, 'signed-in people cannot list reminders');
select throws_ok($$ select mark_reminders_sent('[]') $$, '42501', null, 'or mark them sent');

reset role;
set local role anon;
select throws_ok($$ select save_push_subscription('https://push.example.test/x', 'k', 'a') $$, '42501', null, 'anon cannot save a subscription');
reset role;

-- The Edge Function (service role) asks what is due on 10 Nov, 11 am in Karachi
set local role service_role;
select is(
  (select jsonb_agg(jsonb_build_object('key', key, 'title', title, 'body', body) order by key) from due_reminders('2026-11-10 06:00+00')),
  jsonb_build_array(
    jsonb_build_object('key', 'budget:b6000000-0000-4000-8000-000000000001:near', 'title', 'Food budget is at 90%', 'body', 'Rs. 1,000 left this month.'),
    jsonb_build_object('key', 'card:a6000000-0000-4000-8000-000000000002:2026-11-01', 'title', 'HBL Visa payment due', 'body', 'Rs. 5,000 due 11 Nov.'),
    jsonb_build_object('key', 'rule:c6000000-0000-4000-8000-000000000001:2026-11-11', 'title', 'Internet', 'body', 'Due 11 Nov.')),
  'the rule and card payment due soon, and the budget past its alert level, are due');

select mark_reminders_sent('[{"user_id":"aaaaaaaa-0000-4000-8000-000000000001","key":"rule:c6000000-0000-4000-8000-000000000001:2026-11-11"},
                             {"user_id":"aaaaaaaa-0000-4000-8000-000000000001","key":"card:a6000000-0000-4000-8000-000000000002:2026-11-01"},
                             {"user_id":"aaaaaaaa-0000-4000-8000-000000000001","key":"budget:b6000000-0000-4000-8000-000000000001:near"}]');
select is((select count(*)::int from due_reminders('2026-11-10 06:00+00')), 0, 'each reminder is sent once');
reset role;

update profiles set reminders_enabled = false where id = 'aaaaaaaa-0000-4000-8000-000000000001';
delete from reminder_log;
select is((select count(*)::int from due_reminders('2026-11-10 06:00+00')), 0, 'nothing is due for a person who turned reminders off');

select * from finish();
rollback;
