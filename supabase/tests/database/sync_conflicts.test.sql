-- Database tests for Phase 8: every conflict case in the architecture, and the
-- three ways a person can resolve one.
-- Run with:  pnpm db:test   (supabase test db)
begin;
create extension if not exists pgtap with schema extensions;
set search_path = public, extensions;

select plan(36);

insert into auth.users (id, email, aud, role, instance_id)
values
  ('aaaaaaaa-0000-4000-8000-000000000001', 'a@test.local', 'authenticated', 'authenticated', '00000000-0000-0000-0000-000000000000'),
  ('bbbbbbbb-0000-4000-8000-000000000002', 'b@test.local', 'authenticated', 'authenticated', '00000000-0000-0000-0000-000000000000');

select id as food from categories where user_id = 'aaaaaaaa-0000-4000-8000-000000000001' and name = 'Food' \gset

-- push one mutation as the signed-in user from a device; returns the result object
create function pg_temp.push(device text, m text) returns jsonb language sql as $$
  select sync_push(device::uuid, jsonb_build_array(m::jsonb)) -> 0
$$;
-- an expense of `amount` paise from the bank account into Food
create function pg_temp.expense(amount int, p1 text, p2 text) returns text language sql as $$
  select format('[{"id":"%s","account_id":"a8000000-0000-4000-8000-000000000001","amount":%s,"currency":"PKR"},{"id":"%s","category_id":"%s","amount":%s,"currency":"PKR"}]',
    p1, -amount, p2, current_setting('t.food'), amount)
$$;
create function pg_temp.amount(entry text) returns bigint language sql as $$
  select amount from postings where entry_id = entry::uuid and category_id is not null
$$;
select set_config('t.food', :'food', false);

select set_config('request.jwt.claims', '{"sub":"aaaaaaaa-0000-4000-8000-000000000001","role":"authenticated"}', true);
set local role authenticated;

\set d1 '''d8000000-0000-4000-8000-000000000001'''
\set d2 '''d8000000-0000-4000-8000-000000000002'''

select is(pg_temp.push(:d1, '{"mutation_id":"81000000-0000-4000-8000-000000000001","entity":"accounts","op":"upsert","id":"a8000000-0000-4000-8000-000000000001","data":{"kind":"bank","name":"Meezan Current"}}') ->> 'status',
  'applied', 'an account');

-- ---- 1. Two new entries created offline on two devices: both kept -------------
select is(pg_temp.push(:d1, format('{"mutation_id":"81000000-0000-4000-8000-000000000011","entity":"journal_entries","op":"upsert","id":"e8000000-0000-4000-8000-000000000001","data":{"type":"expense","occurred_on":"2026-11-01","description":"Lunch","postings":%s}}',
  pg_temp.expense(100000, 'f8000000-0000-4000-8000-000000000011', 'f8000000-0000-4000-8000-000000000012'))) ->> 'status', 'applied', 'device 1 adds an entry');
select is(pg_temp.push(:d2, format('{"mutation_id":"82000000-0000-4000-8000-000000000011","entity":"journal_entries","op":"upsert","id":"e8000000-0000-4000-8000-000000000002","data":{"type":"expense","occurred_on":"2026-11-01","description":"Dinner","postings":%s}}',
  pg_temp.expense(200000, 'f8000000-0000-4000-8000-000000000021', 'f8000000-0000-4000-8000-000000000022'))) ->> 'status', 'applied', 'device 2 adds another');
select is((select count(*)::int from journal_entries where deleted_at is null), 2, 'both entries are kept');

-- ---- 2. Same entry, only non-financial fields: merged field by field ------------
select is(pg_temp.push(:d1, '{"mutation_id":"81000000-0000-4000-8000-000000000021","entity":"journal_entries","op":"upsert","id":"e8000000-0000-4000-8000-000000000001","base_version":1,"changed":["description"],"data":{"description":"Lunch with Ali"}}') ->> 'status',
  'applied', 'device 1 renames the entry');
select is(pg_temp.push(:d2, '{"mutation_id":"82000000-0000-4000-8000-000000000021","entity":"journal_entries","op":"upsert","id":"e8000000-0000-4000-8000-000000000001","base_version":1,"changed":["notes"],"data":{"notes":"Office canteen"}}') ->> 'status',
  'applied', 'device 2, from the same version, adds a note: no conflict');
select is((select description || ' / ' || notes from journal_entries where id = 'e8000000-0000-4000-8000-000000000001'), 'Lunch with Ali / Office canteen', 'both edits are kept');
select is(pg_temp.push(:d2, '{"mutation_id":"82000000-0000-4000-8000-000000000022","entity":"journal_entries","op":"upsert","id":"e8000000-0000-4000-8000-000000000001","base_version":1,"changed":["description"],"data":{"description":"Team lunch"}}') ->> 'status',
  'applied', 'same field on both devices: the later edit wins');
select is((select description from journal_entries where id = 'e8000000-0000-4000-8000-000000000001'), 'Team lunch', 'later description shows');
reset role;
select ok(exists(select 1 from audit_log where entity = 'journal_entries' and entity_id = 'e8000000-0000-4000-8000-000000000001' and before ->> 'description' = 'Lunch with Ali' and after ->> 'description' = 'Team lunch'),
  'the earlier text is kept in the audit log');
set local role authenticated;
select is(pg_temp.amount('e8000000-0000-4000-8000-000000000001'), 100000::bigint, 'the amount was never touched');

-- ---- 3. A financial field differs: conflict, server version stays ---------------
select is(pg_temp.push(:d2, format('{"mutation_id":"82000000-0000-4000-8000-000000000031","entity":"journal_entries","op":"upsert","id":"e8000000-0000-4000-8000-000000000001","base_version":1,"changed":["postings"],"data":{"postings":%s}}',
  pg_temp.expense(150000, 'f8000000-0000-4000-8000-000000000031', 'f8000000-0000-4000-8000-000000000032'))) ->> 'status', 'conflict', 'an amount changed from an old version is a conflict');
select is(pg_temp.amount('e8000000-0000-4000-8000-000000000001'), 100000::bigint, 'the version showing is unchanged');
select is(jsonb_array_length(sync_open_conflicts()), 1, 'every device can list the open conflict');
select (sync_open_conflicts() -> 0 ->> 'id') as c1 \gset

select set_config('request.jwt.claims', '{"sub":"bbbbbbbb-0000-4000-8000-000000000002","role":"authenticated"}', true);
select is(jsonb_array_length(sync_open_conflicts()), 0, 'another person sees none of it');
select throws_ok(format('select resolve_conflict(%L, %L, %L)', :'c1', 'kept_client', 'd9000000-0000-4000-8000-000000000001'), '42501', 'conflict not found', 'and cannot resolve it');
select set_config('request.jwt.claims', '{"sub":"aaaaaaaa-0000-4000-8000-000000000001","role":"authenticated"}', true);

-- keep mine: the device's amount replaces the one showing
select is(resolve_conflict(:'c1', 'kept_client', :d2) ->> 'status', 'applied', 'keep this device''s version');
select is(pg_temp.amount('e8000000-0000-4000-8000-000000000001'), 150000::bigint, 'the device''s amount now shows');
select is((select description from journal_entries where id = 'e8000000-0000-4000-8000-000000000001'), 'Team lunch', 'other fields stay as they were');
select is(jsonb_array_length(sync_open_conflicts()), 0, 'nothing left open');
select is(resolve_conflict(:'c1', 'kept_client', :d1) ->> 'note', 'already resolved', 'the same choice again is harmless');
select throws_ok(format('select resolve_conflict(%L, %L, %L)', :'c1', 'kept_server', :d1), '55000', null, 'a different choice later is refused');

-- keep both: the device's version becomes a second transaction
select pg_temp.push(:d2, '{"mutation_id":"82000000-0000-4000-8000-000000000040","entity":"journal_entries","op":"upsert","id":"e8000000-0000-4000-8000-000000000002","base_version":1,"changed":["notes"],"data":{"notes":"Birthday"}}');
select is(pg_temp.push(:d1, format('{"mutation_id":"81000000-0000-4000-8000-000000000041","entity":"journal_entries","op":"upsert","id":"e8000000-0000-4000-8000-000000000002","base_version":1,"changed":["occurred_on"],"data":{"occurred_on":"2026-11-02"}}')) ->> 'status',
  'conflict', 'a date changed from an old version is a conflict');
select (sync_open_conflicts() -> 0 ->> 'id') as c2 \gset
select is(resolve_conflict(:'c2', 'kept_both', :d1) ->> 'status', 'applied', 'keep both');
select results_eq($$select occurred_on::text, description, (select amount from postings p where p.entry_id = e.id and p.category_id is not null) from journal_entries e where description = 'Dinner' and deleted_at is null order by occurred_on$$,
  $$values ('2026-11-01', 'Dinner', 200000::bigint), ('2026-11-02', 'Dinner', 200000::bigint)$$, 'the original and the device''s version are both there');
select is((select count(distinct id)::int from postings where entry_id in (select id from journal_entries where description = 'Dinner')), 4, 'the copy has its own posting ids');

-- keep theirs: nothing changes
select pg_temp.push(:d2, format('{"mutation_id":"82000000-0000-4000-8000-000000000051","entity":"journal_entries","op":"upsert","id":"e8000000-0000-4000-8000-000000000002","base_version":1,"changed":["postings"],"data":{"postings":%s}}',
  pg_temp.expense(999900, 'f8000000-0000-4000-8000-000000000051', 'f8000000-0000-4000-8000-000000000052'))) ->> 'status' as s \gset
select (sync_open_conflicts() -> 0 ->> 'id') as c3 \gset
select resolve_conflict(:'c3', 'kept_server', :d2);
select is(pg_temp.amount('e8000000-0000-4000-8000-000000000002'), 200000::bigint, 'keep the version showing: the amount is unchanged');

-- ---- 4. Edited on one device, deleted on another --------------------------------
select is(pg_temp.push(:d2, '{"mutation_id":"82000000-0000-4000-8000-000000000061","entity":"journal_entries","op":"delete","id":"e8000000-0000-4000-8000-000000000001","base_version":2}') ->> 'status',
  'conflict', 'deleting a transaction edited elsewhere is a conflict');
select ok((select deleted_at is null from journal_entries where id = 'e8000000-0000-4000-8000-000000000001'), 'it stays live until the person chooses');
select (sync_open_conflicts() -> 0 ->> 'id') as c4 \gset
select throws_ok(format('select resolve_conflict(%L, %L, %L)', :'c4', 'kept_both', :d2), '22023', null, 'a delete cannot be kept twice');
select resolve_conflict(:'c4', 'kept_client', :d2);
select ok((select deleted_at is not null from journal_entries where id = 'e8000000-0000-4000-8000-000000000001'), 'keep this device''s choice: deleted');

-- ...and a financial edit of a transaction another device deleted
select is(pg_temp.push(:d1, format('{"mutation_id":"81000000-0000-4000-8000-000000000071","entity":"journal_entries","op":"upsert","id":"e8000000-0000-4000-8000-000000000001","base_version":2,"changed":["postings"],"data":{"postings":%s}}',
  pg_temp.expense(120000, 'f8000000-0000-4000-8000-000000000071', 'f8000000-0000-4000-8000-000000000072'))) ->> 'status', 'conflict', 'editing a transaction deleted elsewhere is a conflict');
select (sync_open_conflicts() -> 0 ->> 'id') as c5 \gset
select resolve_conflict(:'c5', 'kept_client', :d1);
select ok((select deleted_at is null from journal_entries where id = 'e8000000-0000-4000-8000-000000000001') and pg_temp.amount('e8000000-0000-4000-8000-000000000001') = 120000,
  'keep this device''s version: restored with its amount');

-- ---- 5. Account settings edited on two devices: merged --------------------------
select pg_temp.push(:d1, '{"mutation_id":"81000000-0000-4000-8000-000000000081","entity":"accounts","op":"upsert","id":"a8000000-0000-4000-8000-000000000001","base_version":1,"changed":["name"],"data":{"name":"Meezan Salary"}}');
select is(pg_temp.push(:d2, '{"mutation_id":"82000000-0000-4000-8000-000000000081","entity":"accounts","op":"upsert","id":"a8000000-0000-4000-8000-000000000001","base_version":1,"changed":["color"],"data":{"color":"#16a34a"}}') ->> 'status',
  'applied', 'account edits from two devices never conflict');
select is((select name || ' ' || color from accounts where id = 'a8000000-0000-4000-8000-000000000001'), 'Meezan Salary #16a34a', 'both settings are kept');

-- ---- 6. The same CSV row imported on two devices: blocked -----------------------
select pg_temp.push(:d1, format('{"mutation_id":"81000000-0000-4000-8000-000000000091","entity":"journal_entries","op":"upsert","id":"e8000000-0000-4000-8000-000000000091","data":{"type":"expense","occurred_on":"2026-11-03","import_hash":"row-abc","postings":%s}}',
  pg_temp.expense(5000, 'f8000000-0000-4000-8000-000000000091', 'f8000000-0000-4000-8000-000000000092')));
select is(pg_temp.push(:d2, format('{"mutation_id":"82000000-0000-4000-8000-000000000091","entity":"journal_entries","op":"upsert","id":"e8000000-0000-4000-8000-000000000092","data":{"type":"expense","occurred_on":"2026-11-03","import_hash":"row-abc","postings":%s}}',
  pg_temp.expense(5000, 'f8000000-0000-4000-8000-000000000093', 'f8000000-0000-4000-8000-000000000094'))) ->> 'code', '23505', 'the second import of the same row is refused');

select * from finish();
rollback;
