-- Sync API (docs/ARCHITECTURE.md, section 4).
--
--   sync_push(device_id, mutations)  apply queued device mutations, in order, idempotently
--   sync_pull(device_id, since, lim) return every row of the caller changed after a cursor
--
-- Both are SECURITY DEFINER: they are the only write path for clients. They never
-- accept a user_id from the client; the owner is always auth.uid().

-- Columns a client may write, per entity. Anything else in the payload is ignored.
create or replace function public._sync_columns(p_entity text)
returns text[]
language sql immutable
set search_path = ''
as $$
  select case p_entity
    when 'profiles' then array['display_name','base_currency','locale','timezone','money_format','week_start','app_lock_enabled']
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

-- Fields whose concurrent change on two devices is a real financial conflict.
create or replace function public._financial_fields()
returns text[]
language sql immutable
set search_path = ''
as $$ select array['type','occurred_on','status','postings'] $$;

create or replace function public._replace_postings(p_uid uuid, p_entry_id uuid, p_postings jsonb)
returns void
language plpgsql
set search_path = ''
as $$
begin
  if p_postings is null or jsonb_typeof(p_postings) <> 'array' then
    raise exception 'postings must be an array' using errcode = '22023';
  end if;
  delete from public.postings where entry_id = p_entry_id and user_id = p_uid;
  insert into public.postings (id, user_id, entry_id, account_id, category_id, amount, currency, memo)
  select r.id, p_uid, p_entry_id, r.account_id, r.category_id, r.amount, r.currency, r.memo
  from jsonb_populate_recordset(null::public.postings, p_postings) r;
end;
$$;

create or replace function public._apply_mutation(p_uid uuid, p_device uuid, m jsonb)
returns jsonb
language plpgsql
set search_path = ''
as $$
declare
  v_entity text := m ->> 'entity';
  v_op text := coalesce(m ->> 'op', 'upsert');
  v_id uuid := (m ->> 'id')::uuid;
  v_base int := (m ->> 'base_version')::int;
  v_data jsonb := coalesce(m -> 'data', '{}'::jsonb);
  v_changed text[];
  v_allowed text[] := public._sync_columns(v_entity);
  v_cols text[];
  v_cur record;
  v_found boolean;
  v_is_entry boolean := v_entity = 'journal_entries';
  v_conflict_id uuid;
  v_set text;
  v_result record;
begin
  if v_allowed is null then
    raise exception 'unknown entity %', v_entity using errcode = '22023';
  end if;
  if v_op not in ('upsert', 'delete') then
    raise exception 'unknown op %', v_op using errcode = '22023';
  end if;
  if v_entity = 'profiles' and v_id <> p_uid then
    raise exception 'profile id must be your user id' using errcode = '42501';
  end if;

  if m ? 'changed' and jsonb_typeof(m -> 'changed') = 'array' then
    select array_agg(x) into v_changed from jsonb_array_elements_text(m -> 'changed') x;
  end if;

  -- Never trust identity fields from the payload.
  v_data := (v_data - 'user_id' - 'version' - 'change_seq' - 'updated_at' - 'created_at'
                    - 'last_device_id' - 'is_system' - 'system_key')
            || jsonb_build_object('id', v_id, 'user_id', p_uid);

  execute format('select user_id, version, deleted_at from public.%I where id = $1 for update', v_entity)
    into v_cur using v_id;
  v_found := v_cur.user_id is not null;

  if v_found and v_cur.user_id <> p_uid then
    raise exception 'row not found' using errcode = '42501';  -- do not reveal other users' ids
  end if;

  -- ---- new row --------------------------------------------------------------
  if not v_found then
    if v_op = 'delete' then
      return jsonb_build_object('status', 'applied', 'note', 'nothing to delete');
    end if;
    select array_agg(c) into v_cols from unnest(v_allowed) c where v_data ? c;
    v_cols := array['id', 'user_id'] || coalesce(v_cols, '{}');
    execute format(
      'insert into public.%I (%s) select %s from jsonb_populate_record(null::public.%I, $1)',
      v_entity,
      (select string_agg(quote_ident(c), ',') from unnest(v_cols) c),
      (select string_agg(quote_ident(c), ',') from unnest(v_cols) c),
      v_entity)
    using v_data;
    if v_is_entry then
      perform public._replace_postings(p_uid, v_id, v_data -> 'postings');
    end if;

  -- ---- delete (tombstone) ----------------------------------------------------
  elsif v_op = 'delete' then
    if v_cur.deleted_at is not null then
      return jsonb_build_object('status', 'applied', 'note', 'already deleted', 'version', v_cur.version);
    end if;
    if v_is_entry and v_base is distinct from v_cur.version then
      -- edited elsewhere since this device saw it: let the person decide
      insert into public.sync_conflicts (user_id, entity, entity_id, base_version, server_version, client_payload, device_id)
      values (p_uid, v_entity, v_id, v_base, v_cur.version, m, p_device)
      returning id into v_conflict_id;
      return jsonb_build_object('status', 'conflict', 'conflict_id', v_conflict_id, 'server_version', v_cur.version);
    end if;
    if v_entity in ('accounts', 'categories') then
      execute format('select is_system from public.%I where id = $1', v_entity) into v_result using v_id;
      if v_result.is_system then
        raise exception 'system rows cannot be deleted' using errcode = '42501';
      end if;
    end if;
    execute format('update public.%I set deleted_at = now() where id = $1', v_entity) using v_id;

  -- ---- update -----------------------------------------------------------------
  else
    if v_base is not distinct from v_cur.version then
      -- clean fast-forward: every field the device sent
      select array_agg(c) into v_cols from unnest(v_allowed) c where v_data ? c;
    else
      -- the row moved on since this device saw it
      if v_changed is null then
        v_changed := array(select c from unnest(v_allowed) c where v_data ? c);
        if v_is_entry and v_data ? 'postings' then v_changed := v_changed || 'postings'; end if;
      end if;
      if v_is_entry and (v_cur.deleted_at is not null or v_changed && public._financial_fields()) then
        insert into public.sync_conflicts (user_id, entity, entity_id, base_version, server_version, client_payload, device_id)
        values (p_uid, v_entity, v_id, v_base, v_cur.version, m, p_device)
        returning id into v_conflict_id;
        return jsonb_build_object('status', 'conflict', 'conflict_id', v_conflict_id, 'server_version', v_cur.version);
      end if;
      -- non-financial or settings fields: merge field by field, this push wins per field
      select array_agg(c) into v_cols from unnest(v_allowed) c where v_data ? c and c = any (v_changed);
    end if;

    v_cols := coalesce(v_cols, '{}');
    if cardinality(v_cols) = 0 then
      v_set := 'id = r.id';  -- still bumps version and change_seq
    else
      select string_agg(format('%1$I = r.%1$I', c), ', ') into v_set from unnest(v_cols) c;
    end if;
    execute format(
      'update public.%I t set %s, deleted_at = null from jsonb_populate_record(null::public.%I, $1) r where t.id = $2',
      v_entity, v_set, v_entity)
    using v_data, v_id;

    if v_is_entry and v_base is not distinct from v_cur.version and v_data ? 'postings' then
      perform public._replace_postings(p_uid, v_id, v_data -> 'postings');
    end if;
  end if;

  execute format('select version, change_seq from public.%I where id = $1', v_entity)
    into v_result using v_id;
  return jsonb_build_object('status', 'applied', 'version', v_result.version, 'change_seq', v_result.change_seq);
end;
$$;

create or replace function public.sync_push(p_device_id uuid, p_mutations jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  m jsonb;
  v_mid uuid;
  v_res jsonb;
  v_out jsonb := '[]'::jsonb;
  v_stored jsonb;
begin
  if v_uid is null then
    raise exception 'not signed in' using errcode = '42501';
  end if;
  if jsonb_typeof(p_mutations) <> 'array' or jsonb_array_length(p_mutations) > 200 then
    raise exception 'mutations must be an array of at most 200 items' using errcode = '22023';
  end if;

  perform set_config('myfinance.device_id', coalesce(p_device_id::text, ''), true);

  insert into public.devices (id, user_id) values (p_device_id, v_uid)
  on conflict (id) do update set last_seen_at = now() where public.devices.user_id = v_uid;

  for m in select * from jsonb_array_elements(p_mutations) loop
    v_mid := (m ->> 'mutation_id')::uuid;
    if v_mid is null then
      raise exception 'mutation_id is required' using errcode = '22023';
    end if;

    select result into v_stored from public.applied_mutations
     where user_id = v_uid and mutation_id = v_mid;
    if found then
      v_out := v_out || (v_stored || jsonb_build_object('replayed', true));
      continue;
    end if;

    begin
      set constraints all deferred;
      v_res := public._apply_mutation(v_uid, p_device_id, m);
      set constraints all immediate;   -- run the ledger checks for this mutation now
      v_res := v_res || jsonb_build_object('mutation_id', v_mid, 'entity', m ->> 'entity', 'id', m ->> 'id');
      insert into public.applied_mutations (user_id, mutation_id, result) values (v_uid, v_mid, v_res);
    exception when others then
      -- this mutation is rolled back alone; the device keeps it and shows the reason
      v_res := jsonb_build_object(
        'mutation_id', v_mid, 'entity', m ->> 'entity', 'id', m ->> 'id',
        'status', 'rejected', 'code', sqlstate, 'error', sqlerrm);
    end;
    v_out := v_out || v_res;
  end loop;

  return v_out;
end;
$$;

create or replace function public.sync_pull(p_device_id uuid, p_since bigint default 0, p_limit int default 500)
returns jsonb
language plpgsql
security definer
set search_path = ''
stable
as $$
declare
  v_uid uuid := auth.uid();
  v_limit int := least(greatest(coalesce(p_limit, 500), 1), 1000);
  v_rows jsonb;
  v_count int;
  v_cursor bigint;
begin
  if v_uid is null then
    raise exception 'not signed in' using errcode = '42501';
  end if;

  with changes as (
    select 'profiles' as entity, t.change_seq, to_jsonb(t) as row from public.profiles t where t.user_id = v_uid and t.change_seq > p_since
    union all select 'accounts', t.change_seq, to_jsonb(t) from public.accounts t where t.user_id = v_uid and t.change_seq > p_since
    union all select 'credit_card_details', t.change_seq, to_jsonb(t) from public.credit_card_details t where t.user_id = v_uid and t.change_seq > p_since
    union all select 'loan_details', t.change_seq, to_jsonb(t) from public.loan_details t where t.user_id = v_uid and t.change_seq > p_since
    union all select 'categories', t.change_seq, to_jsonb(t) from public.categories t where t.user_id = v_uid and t.change_seq > p_since
    union all select 'recurring_rules', t.change_seq, to_jsonb(t) from public.recurring_rules t where t.user_id = v_uid and t.change_seq > p_since
    union all select 'import_batches', t.change_seq, to_jsonb(t) from public.import_batches t where t.user_id = v_uid and t.change_seq > p_since
    union all select 'journal_entries', t.change_seq,
        to_jsonb(t) || jsonb_build_object('postings', coalesce(
          (select jsonb_agg(to_jsonb(p) order by p.id) from public.postings p where p.entry_id = t.id), '[]'::jsonb))
      from public.journal_entries t where t.user_id = v_uid and t.change_seq > p_since
    union all select 'attachments', t.change_seq, to_jsonb(t) from public.attachments t where t.user_id = v_uid and t.change_seq > p_since
    union all select 'budgets', t.change_seq, to_jsonb(t) from public.budgets t where t.user_id = v_uid and t.change_seq > p_since
    union all select 'card_statements', t.change_seq, to_jsonb(t) from public.card_statements t where t.user_id = v_uid and t.change_seq > p_since
  ),
  page as (
    select * from changes order by change_seq limit v_limit + 1
  )
  select
    coalesce(jsonb_agg(jsonb_build_object('entity', entity, 'change_seq', change_seq, 'row', row) order by change_seq)
             filter (where rn <= v_limit), '[]'::jsonb),
    count(*),
    max(change_seq) filter (where rn <= v_limit)
  into v_rows, v_count, v_cursor
  from (select *, row_number() over (order by change_seq) as rn from page) x;

  return jsonb_build_object(
    'changes', v_rows,
    'cursor', coalesce(v_cursor, p_since),
    'has_more', v_count > v_limit);
end;
$$;

-- Devices record how far they have pulled (used by the Sync Center).
create or replace function public.sync_ack_pull(p_device_id uuid, p_cursor bigint, p_label text default null)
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
  insert into public.devices (id, user_id, label, last_pull_seq)
  values (p_device_id, v_uid, left(p_label, 80), p_cursor)
  on conflict (id) do update
    set last_pull_seq = greatest(public.devices.last_pull_seq, excluded.last_pull_seq),
        label = coalesce(excluded.label, public.devices.label),
        last_seen_at = now()
    where public.devices.user_id = v_uid;
end;
$$;

-- Resolve a conflict after the person chose in the Sync Center.
-- kept_server: nothing to change. kept_client / kept_both: the device sends a new
-- mutation (an edit with the current base_version, or a new entry) before calling this.
create or replace function public.resolve_conflict(p_conflict_id uuid, p_resolution text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null then
    raise exception 'not signed in' using errcode = '42501';
  end if;
  update public.sync_conflicts
     set resolved_at = now(), resolution = p_resolution
   where id = p_conflict_id and user_id = auth.uid() and resolved_at is null;
  if not found then
    raise exception 'conflict not found' using errcode = '42501';
  end if;
end;
$$;

-- ---------------------------------------------------------------------------
-- Function privileges: only the public API is callable by signed-in users.
-- ---------------------------------------------------------------------------
revoke execute on all functions in schema public from public, anon, authenticated;
grant execute on function public.sync_push(uuid, jsonb) to authenticated;
grant execute on function public.sync_pull(uuid, bigint, int) to authenticated;
grant execute on function public.sync_ack_pull(uuid, bigint, text) to authenticated;
grant execute on function public.resolve_conflict(uuid, text) to authenticated;
-- account_class_of is used by a generated column and is harmless.
grant execute on function public.account_class_of(public.account_kind) to authenticated;

alter default privileges in schema public revoke execute on functions from public, anon, authenticated;
