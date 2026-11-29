-- Phase 8: sync hardening.
--
--   sync_open_conflicts()            every unresolved conflict of the caller, so each
--                                    device shows the same list, and a conflict survives
--                                    signing out or clearing the device.
--   resolve_conflict(id, choice, d)  applies the person's choice on the server in one
--                                    transaction:
--                                      kept_server  the version showing stays
--                                      kept_client  the device's version replaces it
--                                                   (an edit, a delete, or restoring a
--                                                   row deleted elsewhere)
--                                      kept_both    the device's version is added as a
--                                                   new transaction next to the one showing
--                                    The change goes through sync_push, so it gets the
--                                    same validation, ledger checks and audit log as any
--                                    other change. Calling it again with the same choice
--                                    is harmless.

create or replace function public.sync_open_conflicts()
returns jsonb
language sql
security definer
set search_path = ''
stable
as $$
  select coalesce(jsonb_agg(jsonb_build_object(
      'id', c.id,
      'entity', c.entity,
      'entity_id', c.entity_id,
      'base_version', c.base_version,
      'server_version', c.server_version,
      'client_payload', c.client_payload,
      'device_id', c.device_id,
      'created_at', c.created_at) order by c.created_at), '[]'::jsonb)
  from public.sync_conflicts c
  where c.user_id = auth.uid() and c.resolved_at is null;
$$;

drop function if exists public.resolve_conflict(uuid, text);

create or replace function public.resolve_conflict(p_conflict_id uuid, p_resolution text, p_device_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_c public.sync_conflicts;
  v_m jsonb;
  v_op text;
  v_row jsonb;
  v_postings jsonb;
  v_data jsonb;
  v_res jsonb;
begin
  if v_uid is null then
    raise exception 'not signed in' using errcode = '42501';
  end if;
  if p_resolution not in ('kept_server', 'kept_client', 'kept_both') then
    raise exception 'unknown choice %', p_resolution using errcode = '22023';
  end if;
  if p_device_id is null then
    raise exception 'device id is required' using errcode = '22023';
  end if;

  select * into v_c from public.sync_conflicts
   where id = p_conflict_id and user_id = v_uid
   for update;
  if not found then
    raise exception 'conflict not found' using errcode = '42501';
  end if;
  if v_c.resolved_at is not null then
    if v_c.resolution = p_resolution then
      return jsonb_build_object('status', 'applied', 'note', 'already resolved');
    end if;
    raise exception 'this conflict was already resolved on another device' using errcode = '55000';
  end if;

  v_m := v_c.client_payload;
  v_op := coalesce(v_m ->> 'op', 'upsert');

  if p_resolution <> 'kept_server' then
    execute format('select to_jsonb(t) from public.%I t where t.id = $1 and t.user_id = $2', v_c.entity)
      into v_row using v_c.entity_id, v_uid;
    if v_row is null then
      raise exception 'the row no longer exists' using errcode = '22023';
    end if;
  end if;

  if p_resolution = 'kept_client' then
    -- the device's change, now built on the version that is showing
    v_m := (v_m - 'changed') || jsonb_build_object(
      'mutation_id', v_c.id,
      'base_version', (v_row ->> 'version')::int);
    v_res := public.sync_push(p_device_id, jsonb_build_array(v_m)) -> 0;

  elsif p_resolution = 'kept_both' then
    if v_c.entity <> 'journal_entries' or v_op <> 'upsert' then
      raise exception 'only an edited transaction can be kept twice' using errcode = '22023';
    end if;
    select coalesce(jsonb_agg(to_jsonb(p) order by p.id), '[]'::jsonb) into v_postings
      from public.postings p where p.entry_id = v_c.entity_id;
    -- the showing row with the device's fields on top, as a new transaction
    v_data := (v_row || coalesce(v_m -> 'data', '{}'::jsonb))
      - 'id' - 'version' - 'change_seq' - 'created_at' - 'updated_at' - 'deleted_at'
      - 'recurring_rule_id' - 'recurrence_date' - 'import_hash' - 'import_batch_id';
    v_data := v_data || jsonb_build_object('postings', (
      select coalesce(jsonb_agg(p || jsonb_build_object('id', gen_random_uuid())), '[]'::jsonb)
        from jsonb_array_elements(coalesce(v_m -> 'data' -> 'postings', v_postings)) p));
    v_res := public.sync_push(p_device_id, jsonb_build_array(jsonb_build_object(
      'mutation_id', v_c.id,
      'entity', 'journal_entries',
      'op', 'upsert',
      'id', gen_random_uuid(),
      'base_version', null,
      'data', v_data))) -> 0;
  end if;

  if v_res is not null and v_res ->> 'status' <> 'applied' then
    raise exception '%', coalesce(v_res ->> 'error', 'the change could not be applied')
      using errcode = coalesce(nullif(v_res ->> 'code', ''), '22023');
  end if;

  update public.sync_conflicts
     set resolved_at = now(), resolution = p_resolution
   where id = v_c.id;

  return coalesce(v_res, jsonb_build_object('status', 'applied'));
end;
$$;

revoke execute on function public.sync_open_conflicts() from public, anon;
revoke execute on function public.resolve_conflict(uuid, text, uuid) from public, anon;
grant execute on function public.sync_open_conflicts() to authenticated;
grant execute on function public.resolve_conflict(uuid, text, uuid) to authenticated;
