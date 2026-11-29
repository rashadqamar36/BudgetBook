-- Phase 9: security review fixes.
--
-- 1. reminder_log kept Supabase's default grants, so anon and authenticated held
--    every privilege on it. Row Level Security already blocked reads and writes,
--    but TRUNCATE bypasses RLS, so the grants are removed: only the reminder
--    functions (service role) touch this table.
-- 2. The views are security_invoker, so they could never show anon anything; the
--    grant is removed anyway so the anon key reaches nothing in this schema.
-- 3. New tables and functions no longer get Supabase's default grants. Every table
--    and function must be granted on purpose, as all existing ones are.
--    supabase/tests/database/security.test.sql checks all of this.
-- (2b) The same goes for the identity sequence behind audit_log.

revoke all on public.reminder_log from anon, authenticated;

-- identity sequences (audit_log) also kept the default grants; nothing outside the
-- security definer functions needs them
revoke all on all sequences in schema public from anon, authenticated;

revoke all on public.v_live_postings, public.v_account_balances,
              public.v_monthly_category_totals, public.v_budget_progress from anon;

alter default privileges in schema public revoke all on tables from anon, authenticated;
alter default privileges in schema public revoke all on sequences from anon, authenticated;
alter default privileges in schema public revoke execute on functions from public, anon, authenticated;
