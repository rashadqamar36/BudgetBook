-- Phase 6: budgets, recurring transactions and reminders (docs/ARCHITECTURE.md, section "Budgets, recurring and reminders").
--
--   1. Reminder settings on the profile.
--   2. Recurring occurrences generated on two devices are written once: the second
--      device's copy of an occurrence the server already has is not a conflict.
--   3. Web push subscriptions, saved and removed by the signed-in person.
--   4. due_reminders / mark_reminders_sent for the send-reminders Edge Function
--      (service role only; nothing here is callable by a browser).

-- ---------------------------------------------------------------------------
-- 1. Reminder settings
-- ---------------------------------------------------------------------------
alter table public.profiles
  add column reminders_enabled boolean not null default true,
  add column reminder_days_before smallint not null default 2 check (reminder_days_before between 0 and 14);

create or replace function public._sync_columns(p_entity text)
returns text[]
language sql immutable
set search_path = ''
as $$
  select case p_entity
    when 'profiles' then array['display_name','base_currency','locale','timezone','money_format','week_start','app_lock_enabled','reminders_enabled','reminder_days_before']
    when 'accounts' then array['kind','name','institution_name','number_last4','currency','color','icon','notes','opening_date','archived_at','sort_order']
    when 'credit_card_details' then array['card_name','network','credit_limit','statement_day','due_days_after_statement','due_day','last4']
    when 'loan_details' then array['counterparty','principal','interest_rate_bps','start_date','due_date','installment_amount']
    when 'categories' then array['kind','name','parent_id','icon','color','archived_at','sort_order']
    when 'budgets' then array['category_id','month','amount','alert_at_pct']
    when 'recurring_rules' then array['description','template','freq','interval_count','by_month_day','start_date','end_date','mode','next_due_on','paused_at']
    when 'import_batches' then array['account_id','file_name','column_mapping','row_count','status']
    when 'attachments' then array['entry_id','storage_path','mime_type','size_bytes','sha256']
    when 'journal_entries' then array['type','occurred_on','occurred_at','description','payee_or_source','reference','notes','payment_method','recurring_rule_id','recurrence_date','import_batch_id','import_hash','status']
    else null
  end
$$;

-- ---------------------------------------------------------------------------
-- 2. Recurring occurrences: generated once, whichever device gets there first
-- ---------------------------------------------------------------------------
-- An occurrence's id is derived from (rule, date), so two devices that were offline
-- both create the same row. The second push arrives with no base version for a row
-- the server already has. Without this, the base rules would file it as a conflict.
--
--   * same money (type, date, status and postings) as the server's copy: applied,
--     and the device takes the server's copy (restore = true)
--   * deleted on the server: applied, and stays deleted. A generated occurrence
--     never brings back one the person removed on another device.
--   * different money: a real conflict, for the person to decide in the Sync Center
alter function public._apply_mutation(uuid, uuid, jsonb) rename to _apply_mutation_base;

create or replace function public._apply_mutation(p_uid uuid, p_device uuid, m jsonb)
returns jsonb
language plpgsql
set search_path = ''
as $$
declare
  v_id uuid;
  v_data jsonb := coalesce(m -> 'data', '{}'::jsonb);
  v_cur public.journal_entries;
  v_same boolean;
  v_conflict_id uuid;
begin
  if m ->> 'entity' is distinct from 'journal_entries'
     or coalesce(m ->> 'op', 'upsert') <> 'upsert'
     or m ->> 'base_version' is not null
     or v_data ->> 'recurring_rule_id' is null then
    return public._apply_mutation_base(p_uid, p_device, m);
  end if;

  v_id := (m ->> 'id')::uuid;
  select * into v_cur from public.journal_entries where id = v_id for update;
  if not found then
    return public._apply_mutation_base(p_uid, p_device, m);
  end if;
  if v_cur.user_id <> p_uid then
    raise exception 'row not found' using errcode = '42501';
  end if;

  if v_cur.deleted_at is not null then
    return jsonb_build_object('status', 'applied', 'note', 'occurrence deleted elsewhere',
                              'version', v_cur.version, 'change_seq', v_cur.change_seq, 'restore', true);
  end if;

  v_same := v_cur.type::text = v_data ->> 'type'
    and v_cur.occurred_on::text = v_data ->> 'occurred_on'
    and v_cur.status = coalesce(v_data ->> 'status', 'posted')
    and v_cur.recurring_rule_id::text = v_data ->> 'recurring_rule_id'
    and v_cur.recurrence_date::text = v_data ->> 'recurrence_date'
    and jsonb_typeof(v_data -> 'postings') = 'array'
    and (
      select coalesce(array_agg(k order by k), '{}')
      from (select concat_ws('|', p.account_id, p.category_id, p.amount, p.currency) as k
            from public.postings p where p.entry_id = v_id) s
    ) = (
      select coalesce(array_agg(k order by k), '{}')
      from (select concat_ws('|', x ->> 'account_id', x ->> 'category_id', x ->> 'amount', x ->> 'currency') as k
            from jsonb_array_elements(v_data -> 'postings') x) s
    );

  if v_same then
    return jsonb_build_object('status', 'applied', 'note', 'occurrence already recorded',
                              'version', v_cur.version, 'change_seq', v_cur.change_seq, 'restore', true);
  end if;

  insert into public.sync_conflicts (user_id, entity, entity_id, base_version, server_version, client_payload, device_id)
  values (p_uid, 'journal_entries', v_id, null, v_cur.version, m, p_device)
  returning id into v_conflict_id;
  return jsonb_build_object('status', 'conflict', 'conflict_id', v_conflict_id, 'server_version', v_cur.version);
end;
$$;

-- ---------------------------------------------------------------------------
-- 3. Web push subscriptions
-- ---------------------------------------------------------------------------
-- The browser hands out an endpoint plus two public keys; none of them is a secret
-- of the person's, but only the owner may add or remove theirs.
create or replace function public.save_push_subscription(p_endpoint text, p_p256dh text, p_auth text, p_device_id uuid default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
begin
  if v_uid is null then
    raise exception 'not signed in' using errcode = '42501';
  end if;
  if p_endpoint is null or p_endpoint not like 'https://%' or char_length(p_endpoint) > 1000 then
    raise exception 'invalid push endpoint' using errcode = '22023';
  end if;
  if coalesce(char_length(p_p256dh), 0) not between 1 and 200 or coalesce(char_length(p_auth), 0) not between 1 and 100 then
    raise exception 'invalid push keys' using errcode = '22023';
  end if;
  if p_device_id is not null and not exists (select 1 from public.devices where id = p_device_id and user_id = v_uid) then
    p_device_id := null;  -- a device this person has not synced from yet
  end if;
  -- An endpoint belongs to one browser; if someone else signed in there before,
  -- the subscription moves to whoever is signed in now.
  insert into public.push_subscriptions (user_id, device_id, endpoint, p256dh, auth)
  values (v_uid, p_device_id, p_endpoint, p_p256dh, p_auth)
  on conflict (endpoint) do update
    set user_id = excluded.user_id, device_id = excluded.device_id,
        p256dh = excluded.p256dh, auth = excluded.auth, created_at = now();
end;
$$;

create or replace function public.delete_push_subscription(p_endpoint text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null then
    raise exception 'not signed in' using errcode = '42501';
  end if;
  delete from public.push_subscriptions where endpoint = p_endpoint and user_id = auth.uid();
end;
$$;

-- ---------------------------------------------------------------------------
-- 4. Reminders
-- ---------------------------------------------------------------------------
-- What was sent, so each reminder goes out once. Service only: no client grants.
create table public.reminder_log (
  user_id uuid not null references auth.users (id) on delete cascade,
  key text not null check (char_length(key) <= 200),
  sent_at timestamptz not null default now(),
  primary key (user_id, key)
);
alter table public.reminder_log enable row level security;
create policy reminder_log_postgres on public.reminder_log for all to postgres using (true) with check (true);

-- The given day in a month, moved back to the month's last day when it is shorter.
create or replace function public._day_in_month(p_month date, p_day int)
returns date
language sql immutable
set search_path = ''
as $$
  select date_trunc('month', p_month)::date
         + (least(p_day, extract(day from (date_trunc('month', p_month) + interval '1 month - 1 day'))::int) - 1)
$$;

-- Money format for a push message: "Rs. 12,500" (whole units; the app shows the exact figure).
create or replace function public._reminder_money(p_minor bigint, p_format jsonb)
returns text
language sql immutable
set search_path = ''
as $$
  select concat(
    coalesce(p_format ->> 'symbol', 'Rs.'),
    case when coalesce((p_format ->> 'space')::boolean, true) then ' ' else '' end,
    to_char(round(abs(p_minor) / power(10, coalesce((p_format ->> 'decimals')::int, 2))), 'FM999,999,999,999,990'))
$$;

/**
 * Reminders due now that were not sent yet, for every person who has push on:
 *   rule:<id>:<date>        a "remind me" recurring payment due within the lead days (or late)
 *   card:<id>:<statement>   a card statement with money still owed, due within the lead days
 *   budget:<id>:near|over   a budget this month past its alert level, or over
 */
create or replace function public.due_reminders(p_now timestamptz default now())
returns table (user_id uuid, key text, title text, body text, url text)
language sql
stable
security definer
set search_path = ''
as $$
  with people as (
    select pr.id as uid, (p_now at time zone pr.timezone)::date as today,
           pr.reminder_days_before as lead, pr.money_format as fmt, pr.base_currency as currency
    from public.profiles pr
    where pr.reminders_enabled and pr.deleted_at is null
      and exists (select 1 from public.push_subscriptions s where s.user_id = pr.id)
  ),
  rules as (
    select pe.uid, 'rule:' || r.id || ':' || r.next_due_on as key,
           coalesce(nullif(r.description, ''), nullif(r.template ->> 'description', ''), 'Recurring payment') as title,
           case
             when r.next_due_on < pe.today then 'Was due ' || to_char(r.next_due_on, 'FMDD Mon') || '. Record it or skip it.'
             when r.next_due_on = pe.today then 'Due today. Record it when it is paid.'
             else 'Due ' || to_char(r.next_due_on, 'FMDD Mon') || '.'
           end as body,
           '/budgets/?tab=recurring' as url
    from people pe
    join public.recurring_rules r on r.user_id = pe.uid
    where r.deleted_at is null and r.paused_at is null and r.mode = 'remind'
      and r.next_due_on is not null
      and (r.end_date is null or r.next_due_on <= r.end_date)
      and r.next_due_on <= pe.today + pe.lead
      and r.next_due_on >= pe.today - 7       -- a long-forgotten rule does not keep pinging
  ),
  cards as (
    select pe.uid, c.id as card_id, a.name, pe.today, pe.lead, pe.fmt,
           case when public._day_in_month(pe.today, c.statement_day) <= pe.today
                then public._day_in_month(pe.today, c.statement_day)
                else public._day_in_month((pe.today - interval '1 month')::date, c.statement_day) end as closed_on,
           c.due_day, c.due_days_after_statement
    from people pe
    join public.credit_card_details c on c.user_id = pe.uid and c.deleted_at is null
    join public.accounts a on a.id = c.id and a.deleted_at is null and a.archived_at is null
  ),
  card_due as (
    select cd.*,
           case when cd.due_days_after_statement is not null then cd.closed_on + cd.due_days_after_statement
                when public._day_in_month(cd.closed_on, coalesce(cd.due_day, 1)) > cd.closed_on
                  then public._day_in_month(cd.closed_on, coalesce(cd.due_day, 1))
                else public._day_in_month((cd.closed_on + interval '1 month')::date, coalesce(cd.due_day, 1)) end as due_on,
           (select coalesce(sum(case when p.occurred_on <= cd.closed_on then -p.amount
                                     when p.amount > 0 and p.occurred_on <= cd.today then -p.amount
                                     else 0 end), 0)::bigint
              from public.v_live_postings p where p.account_id = cd.card_id) as owed
    from cards cd
  ),
  card_rows as (
    select uid, 'card:' || card_id || ':' || closed_on as key,
           name || ' payment due' as title,
           public._reminder_money(owed, fmt) || ' due ' || case when due_on = today then 'today' else to_char(due_on, 'FMDD Mon') end || '.' as body,
           '/accounts/view/?id=' || card_id as url
    from card_due
    where owed > 0 and due_on >= today and due_on <= today + lead
  ),
  budget_spend as (
    select pe.uid, b.id as budget_id, b.amount, b.alert_at_pct, c.name, pe.fmt,
           coalesce((
             select sum(p.amount)
             from public.v_live_postings p
             join public.categories pc on pc.id = p.category_id
             where p.user_id = pe.uid and p.currency = pe.currency
               and (pc.id = b.category_id or pc.parent_id = b.category_id)
               and p.occurred_on >= b.month and p.occurred_on < (b.month + interval '1 month')
           ), 0)::bigint as spent
    from people pe
    join public.budgets b on b.user_id = pe.uid and b.deleted_at is null
      and b.month = date_trunc('month', pe.today)::date
    join public.categories c on c.id = b.category_id
  ),
  budget_rows as (
    select uid,
           'budget:' || budget_id || ':' || case when spent > amount then 'over' else 'near' end as key,
           case when spent > amount then name || ' budget is over' else name || ' budget is at ' || floor(100.0 * spent / amount) || '%' end as title,
           case when spent > amount
                then 'Spent ' || public._reminder_money(spent, fmt) || ' of ' || public._reminder_money(amount, fmt) || ' this month.'
                else public._reminder_money(amount - spent, fmt) || ' left this month.' end as body,
           '/budgets/' as url
    from budget_spend
    where spent * 100 >= amount * alert_at_pct
  ),
  all_rows as (
    select * from rules
    union all select * from card_rows
    union all select * from budget_rows
  )
  select a.uid, a.key, a.title, a.body, a.url
  from all_rows a
  where not exists (select 1 from public.reminder_log l where l.user_id = a.uid and l.key = a.key)
  order by a.uid, a.key
$$;

create or replace function public.mark_reminders_sent(p_items jsonb)
returns void
language sql
security definer
set search_path = ''
as $$
  insert into public.reminder_log (user_id, key)
  select (x ->> 'user_id')::uuid, x ->> 'key' from jsonb_array_elements(p_items) x
  on conflict do nothing
$$;

-- Old log rows are only needed while a reminder could still be due again.
create or replace function public.prune_reminder_log()
returns void
language sql
security definer
set search_path = ''
as $$ delete from public.reminder_log where sent_at < now() - interval '120 days' $$;

-- ---------------------------------------------------------------------------
-- Privileges
-- ---------------------------------------------------------------------------
revoke execute on function public._apply_mutation(uuid, uuid, jsonb), public._apply_mutation_base(uuid, uuid, jsonb),
  public.save_push_subscription(text, text, text, uuid), public.delete_push_subscription(text),
  public._day_in_month(date, int), public._reminder_money(bigint, jsonb),
  public.due_reminders(timestamptz), public.mark_reminders_sent(jsonb), public.prune_reminder_log()
  from public, anon, authenticated;
grant execute on function public.save_push_subscription(text, text, text, uuid) to authenticated;
grant execute on function public.delete_push_subscription(text) to authenticated;
grant execute on function public.due_reminders(timestamptz), public.mark_reminders_sent(jsonb), public.prune_reminder_log() to service_role;
