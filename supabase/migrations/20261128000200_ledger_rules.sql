-- Ledger integrity rules (docs/ARCHITECTURE.md, section 3).
-- These run inside Postgres so that no client, bug or import can create an
-- unbalanced or mis-shaped entry. The same rules live in src/domain for the UI.

-- ---------------------------------------------------------------------------
-- validate_entry: the full set of rules for one journal entry
-- ---------------------------------------------------------------------------
create or replace function public.validate_entry(p_entry_id uuid)
returns void
language plpgsql
set search_path = ''
as $$
declare
  e record;
  n_lines int;
  n_currencies int;
  total bigint;
  -- account lines by role
  n_acct int;
  n_cash_pos int; n_cash_neg int;          -- bank, savings, current, cash, other_asset
  n_card_pos int; n_card_neg int;          -- credit_card
  n_lpay_pos int; n_lpay_neg int;          -- loan_payable
  n_lrec_pos int; n_lrec_neg int;          -- loan_receivable
  n_equity int;
  n_other int;                              -- other_liability
  n_dead int;                               -- deleted / archived-before-date / foreign
  -- category lines
  n_exp_pos int; n_exp_neg int;
  n_inc_pos int; n_inc_neg int;
  n_cat_dead int;
  n_distinct_acct int;
  v_ok boolean;
begin
  select * into e from public.journal_entries where id = p_entry_id;
  if not found or e.deleted_at is not null or e.status = 'void' then
    return;  -- tombstoned or void entries do not count anywhere
  end if;

  select count(*), count(distinct p.currency), coalesce(sum(p.amount), 0)
    into n_lines, n_currencies, total
    from public.postings p where p.entry_id = p_entry_id;

  if n_lines < 2 then
    raise exception 'entry % must have at least 2 lines', p_entry_id using errcode = '23514';
  end if;
  if total <> 0 then
    raise exception 'entry % is not balanced (lines sum to %)', p_entry_id, total using errcode = '23514';
  end if;
  if n_currencies <> 1 then
    raise exception 'entry % mixes currencies', p_entry_id using errcode = '23514';
  end if;

  select
    count(*),
    count(*) filter (where a.kind in ('bank','savings','current','cash','other_asset') and p.amount > 0),
    count(*) filter (where a.kind in ('bank','savings','current','cash','other_asset') and p.amount < 0),
    count(*) filter (where a.kind = 'credit_card' and p.amount > 0),
    count(*) filter (where a.kind = 'credit_card' and p.amount < 0),
    count(*) filter (where a.kind = 'loan_payable' and p.amount > 0),
    count(*) filter (where a.kind = 'loan_payable' and p.amount < 0),
    count(*) filter (where a.kind = 'loan_receivable' and p.amount > 0),
    count(*) filter (where a.kind = 'loan_receivable' and p.amount < 0),
    count(*) filter (where a.kind = 'equity'),
    count(*) filter (where a.kind = 'other_liability'),
    count(*) filter (where a.deleted_at is not null
                       or (a.archived_at is not null and e.occurred_on > a.archived_at::date)
                       or a.currency <> p.currency),
    count(distinct p.account_id)
  into n_acct, n_cash_pos, n_cash_neg, n_card_pos, n_card_neg, n_lpay_pos, n_lpay_neg,
       n_lrec_pos, n_lrec_neg, n_equity, n_other, n_dead, n_distinct_acct
  from public.postings p
  join public.accounts a on a.id = p.account_id
  where p.entry_id = p_entry_id;

  select
    count(*) filter (where c.kind = 'expense' and p.amount > 0),
    count(*) filter (where c.kind = 'expense' and p.amount < 0),
    count(*) filter (where c.kind = 'income' and p.amount > 0),
    count(*) filter (where c.kind = 'income' and p.amount < 0),
    count(*) filter (where c.deleted_at is not null or c.archived_at is not null and e.occurred_on > c.archived_at::date)
  into n_exp_pos, n_exp_neg, n_inc_pos, n_inc_neg, n_cat_dead
  from public.postings p
  join public.categories c on c.id = p.category_id
  where p.entry_id = p_entry_id;

  if n_dead > 0 or n_cat_dead > 0 then
    raise exception 'entry % uses a deleted or archived account/category, or a currency that does not match the account',
      p_entry_id using errcode = '23514';
  end if;
  if n_distinct_acct <> n_acct then
    raise exception 'entry % uses the same account twice', p_entry_id using errcode = '23514';
  end if;

  -- Shape per type. Counts not mentioned must be zero.
  v_ok := case e.type
    when 'expense' then         -- paid from a cash-like account into expense categories
      n_acct = 1 and n_cash_neg = 1
      and n_exp_pos >= 1 and n_exp_neg = 0 and n_inc_pos + n_inc_neg = 0
    when 'income' then          -- received into a cash-like account from income categories
      n_acct = 1 and n_cash_pos = 1
      and n_inc_neg >= 1 and n_inc_pos = 0 and n_exp_pos + n_exp_neg = 0
    when 'transfer' then        -- between two cash-like accounts, no categories
      n_acct = 2 and n_cash_pos = 1 and n_cash_neg = 1
      and n_exp_pos + n_exp_neg + n_inc_pos + n_inc_neg = 0
    when 'card_purchase' then   -- card liability up, expense once
      n_acct = 1 and n_card_neg = 1
      and n_exp_pos >= 1 and n_exp_neg = 0 and n_inc_pos + n_inc_neg = 0
    when 'card_payment' then    -- bank down, card liability down, no expense
      n_acct = 2 and n_cash_neg = 1 and n_card_pos = 1
      and n_exp_pos + n_exp_neg + n_inc_pos + n_inc_neg = 0
    when 'card_refund' then     -- card liability down, expense reversed
      n_acct = 1 and n_card_pos = 1
      and n_exp_neg >= 1 and n_exp_pos = 0 and n_inc_pos + n_inc_neg = 0
    when 'loan_borrow' then     -- cash in, loan payable up, not income
      n_acct = 2 and n_cash_pos = 1 and n_lpay_neg = 1
      and n_exp_pos + n_exp_neg + n_inc_pos + n_inc_neg = 0
    when 'loan_repay' then      -- cash out, loan payable down, interest is the only expense
      n_acct = 2 and n_cash_neg = 1 and n_lpay_pos = 1
      and n_exp_pos <= 1 and n_exp_neg = 0 and n_inc_pos + n_inc_neg = 0
    when 'loan_give' then       -- cash out, receivable up, not expense
      n_acct = 2 and n_cash_neg = 1 and n_lrec_pos = 1
      and n_exp_pos + n_exp_neg + n_inc_pos + n_inc_neg = 0
    when 'loan_collect' then    -- cash in, receivable down, interest is the only income
      n_acct = 2 and n_cash_pos = 1 and n_lrec_neg = 1
      and n_inc_neg <= 1 and n_inc_pos = 0 and n_exp_pos + n_exp_neg = 0
    when 'opening_balance' then -- one real account against equity
      n_acct = 2 and n_equity = 1
      and n_exp_pos + n_exp_neg + n_inc_pos + n_inc_neg = 0
    when 'adjustment' then      -- same shape as an opening balance
      n_acct = 2 and n_equity = 1
      and n_exp_pos + n_exp_neg + n_inc_pos + n_inc_neg = 0
    else false
  end;
  if not v_ok then
    raise exception 'entry % does not match the rules for type %', p_entry_id, e.type
      using errcode = '23514';
  end if;

  -- Equity is only for opening balances and adjustments; other_liability only there too for now.
  if e.type not in ('opening_balance', 'adjustment') and (n_equity > 0 or n_other > 0) then
    raise exception 'entry % of type % cannot use that account', p_entry_id, e.type using errcode = '23514';
  end if;
end;
$$;

-- Deferred constraint triggers: checked at commit (or at SET CONSTRAINTS IMMEDIATE),
-- after every line of the entry has been written.
create or replace function public.tg_validate_entry_from_posting()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'DELETE' then
    perform public.validate_entry(old.entry_id);
  else
    perform public.validate_entry(new.entry_id);
    if tg_op = 'UPDATE' and old.entry_id <> new.entry_id then
      perform public.validate_entry(old.entry_id);
    end if;
  end if;
  return null;
end;
$$;

create or replace function public.tg_validate_entry()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  perform public.validate_entry(new.id);
  return null;
end;
$$;

create constraint trigger trg_postings_balanced
  after insert or update or delete on public.postings
  deferrable initially deferred
  for each row execute function public.tg_validate_entry_from_posting();

create constraint trigger trg_entry_valid
  after insert or update on public.journal_entries
  deferrable initially deferred
  for each row execute function public.tg_validate_entry();

-- Changing an account's currency after it has postings would corrupt history.
create or replace function public.tg_account_guard()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.currency <> old.currency and exists (
    select 1 from public.postings where account_id = new.id
  ) then
    raise exception 'account currency cannot change once it has transactions' using errcode = '23514';
  end if;
  if new.kind <> old.kind and exists (
    select 1 from public.postings where account_id = new.id
  ) then
    raise exception 'account type cannot change once it has transactions' using errcode = '23514';
  end if;
  return new;
end;
$$;

create trigger trg_account_guard before update on public.accounts
  for each row execute function public.tg_account_guard();

-- ---------------------------------------------------------------------------
-- Audit log: before/after of every financial row
-- ---------------------------------------------------------------------------
create or replace function public.tg_audit()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  row_user uuid;
  row_id uuid;
begin
  row_user := coalesce((to_jsonb(new) ->> 'user_id')::uuid, (to_jsonb(old) ->> 'user_id')::uuid);
  row_id := coalesce((to_jsonb(new) ->> 'id')::uuid, (to_jsonb(old) ->> 'id')::uuid);
  insert into public.audit_log (user_id, entity, entity_id, action, before, after, device_id)
  values (
    row_user, tg_table_name, row_id, lower(tg_op),
    case when tg_op <> 'INSERT' then to_jsonb(old) end,
    case when tg_op <> 'DELETE' then to_jsonb(new) end,
    nullif(current_setting('myfinance.device_id', true), '')::uuid
  );
  return null;
end;
$$;

do $$
declare
  t text;
begin
  foreach t in array array[
    'accounts', 'credit_card_details', 'loan_details', 'categories',
    'recurring_rules', 'journal_entries', 'postings', 'budgets', 'attachments'
  ] loop
    execute format(
      'create trigger trg_audit after insert or update or delete on public.%I
         for each row execute function public.tg_audit()', t);
  end loop;
end
$$;

-- ---------------------------------------------------------------------------
-- New user bootstrap: profile, system equity account, default categories
-- ---------------------------------------------------------------------------
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  c record;
begin
  insert into public.profiles (id, user_id) values (new.id, new.id);

  insert into public.accounts (id, user_id, kind, name, is_system, opening_date)
  values (gen_random_uuid(), new.id, 'equity', 'Opening balance equity', true, current_date);

  for c in
    select * from (values
      ('income',  'Salary',            'briefcase',      null::text, 1),
      ('income',  'Business Income',   'store',          null, 2),
      ('income',  'Teaching Income',   'graduation-cap', null, 3),
      ('income',  'Freelance Income',  'laptop',         null, 4),
      ('income',  'Rental Income',     'home',           null, 5),
      ('income',  'Investment Income', 'trending-up',    null, 6),
      ('income',  'Loan Interest Received', 'percent',   'loan_interest_income', 7),
      ('income',  'Other Income',      'plus-circle',    null, 8),
      ('expense', 'Food',              'utensils',       null, 1),
      ('expense', 'Grocery',           'shopping-basket', null, 2),
      ('expense', 'Fuel',              'fuel',           null, 3),
      ('expense', 'Transport',         'car',            null, 4),
      ('expense', 'Shopping',          'shopping-bag',   null, 5),
      ('expense', 'Electricity',       'zap',            null, 6),
      ('expense', 'Gas',               'flame',          null, 7),
      ('expense', 'Water',             'droplet',        null, 8),
      ('expense', 'Internet',          'wifi',           null, 9),
      ('expense', 'Mobile',            'smartphone',     null, 10),
      ('expense', 'Education',         'book-open',      null, 11),
      ('expense', 'Medical',           'stethoscope',    null, 12),
      ('expense', 'House Maintenance', 'wrench',         null, 13),
      ('expense', 'Entertainment',     'film',           null, 14),
      ('expense', 'Travel',            'plane',          null, 15),
      ('expense', 'Family',            'users',          null, 16),
      ('expense', 'Personal',          'user',           null, 17),
      ('expense', 'Bank Charges and Interest', 'landmark', 'card_charges', 18),
      ('expense', 'Loan Interest',     'percent',        'loan_interest', 19),
      ('expense', 'Other',             'circle-ellipsis', null, 20)
    ) as v(kind, name, icon, system_key, sort_order)
  loop
    insert into public.categories (id, user_id, kind, name, icon, is_system, system_key, sort_order)
    values (gen_random_uuid(), new.id, c.kind::public.category_kind, c.name, c.icon, true, c.system_key, c.sort_order);
  end loop;

  return new;
end;
$$;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();
