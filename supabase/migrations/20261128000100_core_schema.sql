-- MyFinance core schema: double-entry ledger, accounts, categories, budgets,
-- recurring rules, sync bookkeeping. See docs/ARCHITECTURE.md, sections 2 and 3.
--
-- Conventions
--   * ids are UUIDs generated on the device (UUID v7), so rows can be created offline.
--   * money is bigint minor units (paisa for PKR). Never float.
--   * every user-owned table has unique (id, user_id) so children can use composite
--     foreign keys that make cross-user references impossible.
--   * rows are never hard-deleted by clients: deleted_at is a tombstone that syncs.
--   * version, updated_at and change_seq are owned by the server (trigger below).

-- ---------------------------------------------------------------------------
-- Enums
-- ---------------------------------------------------------------------------
create type public.account_kind as enum (
  'bank', 'savings', 'current', 'cash',
  'credit_card', 'loan_payable', 'loan_receivable',
  'other_asset', 'other_liability',
  'equity'                      -- system only: "Opening balance equity"
);

create type public.account_class as enum ('asset', 'liability', 'equity');

create type public.category_kind as enum ('income', 'expense');

create type public.entry_type as enum (
  'expense', 'income', 'transfer',
  'card_purchase', 'card_payment', 'card_refund',
  'loan_borrow', 'loan_repay', 'loan_give', 'loan_collect',
  'opening_balance', 'adjustment'
);

create type public.recurrence_freq as enum ('daily', 'weekly', 'monthly', 'yearly');

-- ---------------------------------------------------------------------------
-- Sync bookkeeping helpers
-- ---------------------------------------------------------------------------

-- One global, strictly increasing sequence. Every insert or update of a synced
-- row takes the next value; devices pull "everything with change_seq > cursor".
create sequence public.change_seq as bigint;

create or replace function public.account_class_of(k public.account_kind)
returns public.account_class
language sql immutable
set search_path = ''
as $$
  select case
    when k in ('bank', 'savings', 'current', 'cash', 'loan_receivable', 'other_asset')
      then 'asset'::public.account_class
    when k in ('credit_card', 'loan_payable', 'other_liability')
      then 'liability'::public.account_class
    else 'equity'::public.account_class
  end
$$;

-- Server-owned sync columns. Clients can never set version, change_seq or
-- updated_at, and can never move a row to another user.
create or replace function public.tg_sync_columns()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    new.version := 1;
    new.created_at := coalesce(new.created_at, now());
  else
    if new.user_id is distinct from old.user_id then
      raise exception 'user_id cannot change' using errcode = '42501';
    end if;
    new.version := old.version + 1;
    new.created_at := old.created_at;
  end if;
  new.updated_at := now();
  new.change_seq := nextval('public.change_seq');
  new.last_device_id := nullif(current_setting('myfinance.device_id', true), '')::uuid;
  return new;
end;
$$;

-- ---------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------

create table public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  user_id uuid not null check (user_id = id),
  display_name text check (char_length(display_name) <= 80),
  base_currency char(3) not null default 'PKR' check (base_currency ~ '^[A-Z]{3}$'),
  locale text not null default 'en-PK' check (char_length(locale) <= 20),
  timezone text not null default 'Asia/Karachi' check (char_length(timezone) <= 64),
  -- {"symbol":"Rs.","symbolPosition":"before","space":true,"decimals":2,"grouping":"international"}
  money_format jsonb not null default
    '{"symbol":"Rs.","symbolPosition":"before","space":true,"decimals":2,"grouping":"international"}'::jsonb,
  week_start smallint not null default 1 check (week_start between 0 and 6),
  app_lock_enabled boolean not null default false,
  version int not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  change_seq bigint not null default 0,
  last_device_id uuid
);

create table public.accounts (
  id uuid primary key,
  user_id uuid not null references auth.users (id) on delete cascade,
  kind public.account_kind not null,
  class public.account_class generated always as (public.account_class_of(kind)) stored,
  name text not null check (char_length(name) between 1 and 80),
  institution_name text check (char_length(institution_name) <= 80),
  -- Only the last 4 digits are ever stored. Full numbers are never collected.
  number_last4 char(4) check (number_last4 ~ '^[0-9]{4}$'),
  currency char(3) not null default 'PKR' check (currency ~ '^[A-Z]{3}$'),
  color text check (color ~ '^#[0-9a-fA-F]{6}$'),
  icon text check (char_length(icon) <= 40),
  notes text check (char_length(notes) <= 1000),
  opening_date date not null default current_date,
  is_system boolean not null default false,
  archived_at timestamptz,
  sort_order int not null default 0,
  version int not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  change_seq bigint not null default 0,
  last_device_id uuid,
  unique (id, user_id),
  check (kind <> 'equity' or is_system)
);

create table public.credit_card_details (
  id uuid primary key,                       -- same id as the credit-card account
  user_id uuid not null references auth.users (id) on delete cascade,
  card_name text check (char_length(card_name) <= 80),
  network text check (network in ('visa', 'mastercard', 'unionpay', 'paypak', 'amex', 'other')),
  credit_limit bigint not null default 0 check (credit_limit >= 0),
  statement_day smallint not null check (statement_day between 1 and 31),
  due_days_after_statement smallint check (due_days_after_statement between 1 and 60),
  due_day smallint check (due_day between 1 and 31),
  last4 char(4) check (last4 ~ '^[0-9]{4}$'),
  version int not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  change_seq bigint not null default 0,
  last_device_id uuid,
  unique (id, user_id),
  foreign key (id, user_id) references public.accounts (id, user_id) on delete cascade,
  check ((due_days_after_statement is null) <> (due_day is null))
);

create table public.loan_details (
  id uuid primary key,                       -- same id as the loan account
  user_id uuid not null references auth.users (id) on delete cascade,
  counterparty text not null check (char_length(counterparty) between 1 and 80),
  principal bigint check (principal > 0),
  interest_rate_bps int check (interest_rate_bps between 0 and 100000),
  start_date date,
  due_date date,
  installment_amount bigint check (installment_amount > 0),
  version int not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  change_seq bigint not null default 0,
  last_device_id uuid,
  unique (id, user_id),
  foreign key (id, user_id) references public.accounts (id, user_id) on delete cascade
);

create table public.categories (
  id uuid primary key,
  user_id uuid not null references auth.users (id) on delete cascade,
  kind public.category_kind not null,
  name text not null check (char_length(name) between 1 and 60),
  parent_id uuid,
  icon text check (char_length(icon) <= 40),
  color text check (color ~ '^#[0-9a-fA-F]{6}$'),
  is_system boolean not null default false,
  system_key text check (char_length(system_key) <= 40),
  archived_at timestamptz,
  sort_order int not null default 0,
  version int not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  change_seq bigint not null default 0,
  last_device_id uuid,
  unique (id, user_id),
  foreign key (parent_id, user_id) references public.categories (id, user_id)
);

create unique index uq_category_name
  on public.categories (user_id, kind, lower(name))
  where deleted_at is null;

create unique index uq_category_system_key
  on public.categories (user_id, system_key)
  where system_key is not null;

create table public.recurring_rules (
  id uuid primary key,
  user_id uuid not null references auth.users (id) on delete cascade,
  description text check (char_length(description) <= 200),
  -- Same shape as an entry payload (type, postings, description ...).
  -- Validated by the same rules as a manual entry when an occurrence is posted.
  template jsonb not null,
  freq public.recurrence_freq not null,
  interval_count smallint not null default 1 check (interval_count between 1 and 366),
  by_month_day smallint check (by_month_day between 1 and 31),
  start_date date not null,
  end_date date,
  mode text not null default 'remind' check (mode in ('auto', 'remind')),
  next_due_on date,
  paused_at timestamptz,
  version int not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  change_seq bigint not null default 0,
  last_device_id uuid,
  unique (id, user_id),
  check (end_date is null or end_date >= start_date)
);

create table public.import_batches (
  id uuid primary key,
  user_id uuid not null references auth.users (id) on delete cascade,
  account_id uuid not null,
  file_name text check (char_length(file_name) <= 200),
  column_mapping jsonb,
  row_count int not null default 0 check (row_count >= 0),
  status text not null default 'imported' check (status in ('imported', 'undone')),
  version int not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  change_seq bigint not null default 0,
  last_device_id uuid,
  unique (id, user_id),
  foreign key (account_id, user_id) references public.accounts (id, user_id)
);

create table public.journal_entries (
  id uuid primary key,
  user_id uuid not null references auth.users (id) on delete cascade,
  type public.entry_type not null,
  occurred_on date not null,
  occurred_at timestamptz,
  description text check (char_length(description) <= 200),
  payee_or_source text check (char_length(payee_or_source) <= 120),
  reference text check (char_length(reference) <= 120),
  notes text check (char_length(notes) <= 2000),
  payment_method text check (char_length(payment_method) <= 40),
  recurring_rule_id uuid,
  recurrence_date date,
  import_batch_id uuid,
  import_hash text check (char_length(import_hash) <= 128),
  status text not null default 'posted' check (status in ('posted', 'void')),
  version int not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  change_seq bigint not null default 0,
  last_device_id uuid,
  unique (id, user_id),
  foreign key (recurring_rule_id, user_id) references public.recurring_rules (id, user_id),
  foreign key (import_batch_id, user_id) references public.import_batches (id, user_id),
  check ((recurring_rule_id is null) = (recurrence_date is null)),
  check (occurred_on between date '1970-01-01' and date '2200-12-31')
);

-- One entry per recurring rule per occurrence date: duplicates are impossible,
-- even when two offline devices generate the same occurrence.
create unique index uq_recurring_occurrence
  on public.journal_entries (recurring_rule_id, recurrence_date)
  where recurring_rule_id is not null and deleted_at is null;

-- The same CSV row cannot be imported twice.
create unique index uq_import_row
  on public.journal_entries (user_id, import_hash)
  where import_hash is not null and deleted_at is null;

create index idx_entries_user_date on public.journal_entries (user_id, occurred_on desc);

create table public.postings (
  id uuid primary key,
  user_id uuid not null references auth.users (id) on delete cascade,
  entry_id uuid not null,
  account_id uuid,
  category_id uuid,
  -- Signed: debit positive, credit negative. Lines of an entry sum to zero.
  amount bigint not null check (amount <> 0 and abs(amount) <= 99999999999999),
  currency char(3) not null check (currency ~ '^[A-Z]{3}$'),
  memo text check (char_length(memo) <= 200),
  foreign key (entry_id, user_id) references public.journal_entries (id, user_id) on delete cascade,
  foreign key (account_id, user_id) references public.accounts (id, user_id),
  foreign key (category_id, user_id) references public.categories (id, user_id),
  check ((account_id is null) <> (category_id is null))
);

create index idx_postings_entry on public.postings (entry_id);
create index idx_postings_account on public.postings (user_id, account_id) where account_id is not null;
create index idx_postings_category on public.postings (user_id, category_id) where category_id is not null;

create table public.attachments (
  id uuid primary key,
  user_id uuid not null references auth.users (id) on delete cascade,
  entry_id uuid not null,
  storage_path text not null check (char_length(storage_path) <= 300),
  mime_type text not null check (mime_type in ('image/jpeg', 'image/png', 'image/heic', 'image/webp', 'application/pdf')),
  size_bytes int not null check (size_bytes between 1 and 10485760),
  sha256 char(64) check (sha256 ~ '^[0-9a-f]{64}$'),
  version int not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  change_seq bigint not null default 0,
  last_device_id uuid,
  unique (id, user_id),
  foreign key (entry_id, user_id) references public.journal_entries (id, user_id) on delete cascade,
  -- receipts live under <user_id>/... in the private bucket
  check (split_part(storage_path, '/', 1) = user_id::text)
);

create table public.budgets (
  id uuid primary key,
  user_id uuid not null references auth.users (id) on delete cascade,
  category_id uuid not null,
  month date not null check (extract(day from month) = 1),
  amount bigint not null check (amount > 0),
  alert_at_pct smallint not null default 80 check (alert_at_pct between 1 and 100),
  version int not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  change_seq bigint not null default 0,
  last_device_id uuid,
  unique (id, user_id),
  foreign key (category_id, user_id) references public.categories (id, user_id)
);

create unique index uq_budget_month
  on public.budgets (user_id, category_id, month)
  where deleted_at is null;

create table public.card_statements (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  account_id uuid not null,
  period_start date not null,
  period_end date not null,
  due_date date not null,
  closing_balance bigint not null,
  minimum_due bigint not null default 0 check (minimum_due >= 0),
  changed_after_close boolean not null default false,
  version int not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  change_seq bigint not null default 0,
  last_device_id uuid,
  unique (id, user_id),
  unique (account_id, period_end),
  foreign key (account_id, user_id) references public.accounts (id, user_id),
  check (period_end >= period_start and due_date >= period_end)
);

create table public.devices (
  id uuid primary key,
  user_id uuid not null references auth.users (id) on delete cascade,
  label text check (char_length(label) <= 80),
  last_seen_at timestamptz not null default now(),
  last_pull_seq bigint not null default 0,
  created_at timestamptz not null default now()
);

create table public.push_subscriptions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  device_id uuid references public.devices (id) on delete cascade,
  endpoint text not null unique check (endpoint like 'https://%'),
  p256dh text not null,
  auth text not null,
  created_at timestamptz not null default now()
);

-- Idempotency: a mutation id is applied at most once; retries get the stored result.
create table public.applied_mutations (
  user_id uuid not null references auth.users (id) on delete cascade,
  mutation_id uuid not null,
  result jsonb not null,
  applied_at timestamptz not null default now(),
  primary key (user_id, mutation_id)
);

-- Losing versions of conflicts. Never dropped silently.
create table public.sync_conflicts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  entity text not null,
  entity_id uuid not null,
  base_version int,
  server_version int not null,
  client_payload jsonb not null,
  device_id uuid,
  created_at timestamptz not null default now(),
  resolved_at timestamptz,
  resolution text check (resolution in ('kept_server', 'kept_client', 'kept_both'))
);

create index idx_conflicts_open on public.sync_conflicts (user_id) where resolved_at is null;

-- Insert-only history of every financial change.
create table public.audit_log (
  id bigint generated always as identity primary key,
  user_id uuid not null,
  entity text not null,
  entity_id uuid not null,
  action text not null check (action in ('insert', 'update', 'delete')),
  before jsonb,
  after jsonb,
  device_id uuid,
  at timestamptz not null default now()
);

create index idx_audit_entity on public.audit_log (user_id, entity, entity_id);

-- ---------------------------------------------------------------------------
-- Sync column triggers on every synced table
-- ---------------------------------------------------------------------------
do $$
declare
  t text;
begin
  foreach t in array array[
    'profiles', 'accounts', 'credit_card_details', 'loan_details', 'categories',
    'recurring_rules', 'import_batches', 'journal_entries', 'attachments',
    'budgets', 'card_statements'
  ] loop
    execute format(
      'create trigger trg_sync_columns before insert or update on public.%I
         for each row execute function public.tg_sync_columns()', t);
    execute format('create index idx_%s_change_seq on public.%I (user_id, change_seq)', t, t);
  end loop;
end
$$;
