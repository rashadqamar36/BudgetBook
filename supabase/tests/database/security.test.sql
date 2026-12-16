-- Security review checks (docs/SECURITY-REVIEW.md). These look at the whole schema,
-- so a table or function added later without the right protection fails here.
-- Run with:  pnpm db:test   (supabase test db)
begin;
create extension if not exists pgtap with schema extensions;
set search_path = public, extensions;

select plan(13);

select is(
  (select coalesce(array_agg(c.relname::text order by c.relname), '{}') from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relkind = 'r' and not c.relrowsecurity),
  '{}'::text[], 'Row Level Security is on for every table');

select is(
  (select coalesce(array_agg(c.relname::text order by c.relname), '{}') from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relkind in ('r', 'v', 'm', 'S')
      and (has_table_privilege('anon', c.oid, 'select,insert,update,delete,truncate,references,trigger'))),
  '{}'::text[], 'the anon key can reach no table, view or sequence');

select is(
  (select coalesce(array_agg(c.relname::text order by c.relname), '{}') from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relkind = 'r'
      and has_table_privilege('authenticated', c.oid, 'insert,update,delete,truncate,references,trigger')),
  '{}'::text[], 'signed-in users cannot write any table directly; writes go through sync_push');

select is(
  (select coalesce(array_agg(c.relname::text order by c.relname), '{}') from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relkind = 'v' and not coalesce('security_invoker=true' = any (c.reloptions), false)),
  '{}'::text[], 'every view runs with the caller''s rights, so RLS applies');

select is(
  (select coalesce(array_agg(p.proname::text order by p.proname), '{}') from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.prosecdef
      and not exists (select 1 from unnest(coalesce(p.proconfig, '{}')) x where x like 'search_path=%')),
  '{}'::text[], 'every security definer function pins its search_path');

select is(
  (select coalesce(array_agg(p.proname::text order by p.proname), '{}') from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and has_function_privilege('anon', p.oid, 'execute')),
  array['invite_check'], 'the anon key can call only the invite link check');

select is(
  (select array_agg(distinct p.proname::text order by p.proname::text) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and has_function_privilege('authenticated', p.oid, 'execute')),
  array['account_class_of', 'delete_push_subscription', 'invite_check', 'invite_create', 'invite_list',
        'invite_revoke', 'is_app_owner', 'resolve_conflict', 'save_push_subscription',
        'sync_ack_pull', 'sync_open_conflicts', 'sync_pull', 'sync_push'],
  'signed-in users can call exactly the public API');

select is(
  (select array_agg(distinct p.proname::text order by p.proname::text) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname in ('due_reminders', 'mark_reminders_sent', 'prune_reminder_log')
      and not has_function_privilege('authenticated', p.oid, 'execute') and has_function_privilege('service_role', p.oid, 'execute')),
  array['due_reminders', 'mark_reminders_sent', 'prune_reminder_log'],
  'reminder functions are for the server only');

select ok(
  not has_function_privilege('authenticated', 'public.invite_create_admin(text, int)', 'execute')
    and has_function_privilege('service_role', 'public.invite_create_admin(text, int)', 'execute'),
  'making invite links without the owner is for the server only');

select results_eq(
  $$select public, file_size_limit::bigint from storage.buckets where id = 'receipts'$$,
  $$values (false, 10485760::bigint)$$, 'the receipts bucket is private and limited to 10 MB');

select ok(
  (select allowed_mime_types <@ array['image/jpeg', 'image/png', 'image/heic', 'image/webp', 'application/pdf'] from storage.buckets where id = 'receipts'),
  'receipts accept photos and PDFs only');

select is(
  (select count(*)::int from pg_policies where schemaname = 'storage' and tablename = 'objects' and policyname like 'receipts_%'
     and qual not like '%auth.uid()%' and coalesce(with_check, '') not like '%auth.uid()%'),
  0, 'every receipts storage policy is tied to the signed-in user');

-- No column anywhere could hold a full card number, CVV, PIN or password.
select is(
  (select coalesce(array_agg(table_name || '.' || column_name order by 1), '{}') from information_schema.columns
    where table_schema = 'public' and column_name ~* '(cvv|cvc|pin$|pin_|password|passcode|card_number|account_number|iban|otp)'),
  '{}'::text[], 'no column stores a CVV, PIN, password or full account number');

select * from finish();
rollback;
