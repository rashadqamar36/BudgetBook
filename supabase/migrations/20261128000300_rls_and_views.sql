-- Row Level Security, grants and derived views (docs/ARCHITECTURE.md, sections 2 and 7).
--
-- Model: clients may READ their own rows directly (RLS), but every WRITE goes
-- through the security-definer sync functions in the next migration. That keeps
-- all validation, idempotency and conflict handling in one audited place.

do $$
declare
  t text;
begin
  foreach t in array array[
    'profiles', 'accounts', 'credit_card_details', 'loan_details', 'categories',
    'recurring_rules', 'import_batches', 'journal_entries', 'postings', 'attachments',
    'budgets', 'card_statements', 'devices', 'push_subscriptions',
    'applied_mutations', 'sync_conflicts', 'audit_log'
  ] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('alter table public.%I force row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('grant select on public.%I to authenticated', t);
    execute format(
      'create policy %I on public.%I for select to authenticated using (user_id = (select auth.uid()))',
      t || '_select_own', t);
  end loop;
end
$$;

-- The service role (Edge Functions only, never shipped to the browser) keeps full access.
grant all on all tables in schema public to service_role;
grant usage, select on sequence public.change_seq to service_role;
revoke all on sequence public.change_seq from anon, authenticated;

-- FORCE RLS also applies to the table owner. The definer functions and triggers run
-- as the owner, so give the owner an explicit bypass policy on each table.
do $$
declare
  t text;
begin
  foreach t in array array[
    'profiles', 'accounts', 'credit_card_details', 'loan_details', 'categories',
    'recurring_rules', 'import_batches', 'journal_entries', 'postings', 'attachments',
    'budgets', 'card_statements', 'devices', 'push_subscriptions',
    'applied_mutations', 'sync_conflicts', 'audit_log'
  ] loop
    execute format(
      'create policy %I on public.%I for all to postgres using (true) with check (true)',
      t || '_owner_all', t);
  end loop;
end
$$;

-- ---------------------------------------------------------------------------
-- Derived views. security_invoker = true makes them obey the caller's RLS.
-- Balances are never stored; they are always the sum of postings.
-- ---------------------------------------------------------------------------
create view public.v_live_postings
with (security_invoker = true) as
select p.*, e.occurred_on, e.type as entry_type
from public.postings p
join public.journal_entries e on e.id = p.entry_id
where e.deleted_at is null and e.status = 'posted';

create view public.v_account_balances
with (security_invoker = true) as
select
  a.id as account_id,
  a.user_id,
  a.kind,
  a.class,
  a.name,
  a.currency,
  a.archived_at,
  coalesce(sum(p.amount), 0)::bigint as balance,
  case when a.class = 'liability' then -coalesce(sum(p.amount), 0) else null end::bigint as outstanding,
  cc.credit_limit,
  case when a.kind = 'credit_card'
       then (cc.credit_limit + coalesce(sum(p.amount), 0))::bigint end as available_credit
from public.accounts a
left join public.v_live_postings p on p.account_id = a.id
left join public.credit_card_details cc on cc.id = a.id and cc.deleted_at is null
where a.deleted_at is null
group by a.id, cc.credit_limit;

-- Income and expense per category per calendar month.
create view public.v_monthly_category_totals
with (security_invoker = true) as
select
  p.user_id,
  date_trunc('month', p.occurred_on)::date as month,
  c.id as category_id,
  c.kind,
  c.name,
  p.currency,
  case when c.kind = 'expense' then sum(p.amount) else -sum(p.amount) end::bigint as total
from public.v_live_postings p
join public.categories c on c.id = p.category_id
group by p.user_id, date_trunc('month', p.occurred_on), c.id, p.currency;

create view public.v_budget_progress
with (security_invoker = true) as
select
  b.id as budget_id,
  b.user_id,
  b.category_id,
  b.month,
  b.amount as budget,
  coalesce(t.total, 0)::bigint as spent,
  (b.amount - coalesce(t.total, 0))::bigint as remaining,
  round(100.0 * coalesce(t.total, 0) / b.amount, 1) as percent_used,
  b.alert_at_pct
from public.budgets b
left join public.v_monthly_category_totals t
  on t.category_id = b.category_id and t.month = b.month
where b.deleted_at is null;

grant select on public.v_live_postings, public.v_account_balances,
  public.v_monthly_category_totals, public.v_budget_progress to authenticated;

-- ---------------------------------------------------------------------------
-- Storage: private receipts bucket, one folder per user
-- ---------------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('receipts', 'receipts', false, 10485760,
        array['image/jpeg', 'image/png', 'image/heic', 'image/webp', 'application/pdf'])
on conflict (id) do nothing;

create policy receipts_select_own on storage.objects for select to authenticated
  using (bucket_id = 'receipts' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy receipts_insert_own on storage.objects for insert to authenticated
  with check (bucket_id = 'receipts' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy receipts_delete_own on storage.objects for delete to authenticated
  using (bucket_id = 'receipts' and (storage.foldername(name))[1] = (select auth.uid())::text);
