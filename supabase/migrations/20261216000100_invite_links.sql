-- One-time invite links.
--
-- A new account can only be made with an invite link from the app's owner. Each
-- link makes exactly one account and then stops working, so a link that is
-- forwarded to someone else is useless once the first person has used it.
--
-- The check is in the database, on auth.users itself, so it cannot be skipped by
-- calling the Supabase sign-up API directly with the public key.
--
-- * The owner is the earliest account (seeded below). On a fresh project with no
--   accounts yet, the very first sign-up needs no invite and becomes the owner.
-- * Only a SHA-256 hash of each link's code is stored. The full link is shown to
--   the owner once, when it is made.
-- * Links expire (1 to 30 days) and the owner can cancel an unused one.
-- * Only sign-ups through Supabase Auth are checked; rows a project admin inserts
--   by hand in SQL (as the database tests do) are not.
-- * Existing accounts are untouched: signing in never needs an invite.

create table public.app_owners (
  user_id uuid primary key references auth.users (id) on delete cascade deferrable initially deferred,
  created_at timestamptz not null default now()
);

create table public.invites (
  id uuid primary key default gen_random_uuid(),
  token_hash bytea not null unique,
  note text check (char_length(note) <= 60),
  created_by uuid references auth.users (id) on delete set null,  -- null: made by the server (invite_create_admin)
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  used_at timestamptz,
  -- deferred: the account is still being inserted when its invite is marked used
  used_by uuid references auth.users (id) on delete set null deferrable initially deferred,
  used_username text,
  revoked_at timestamptz
);

-- No policies and no grants: only the functions below read or write these tables.
alter table public.app_owners enable row level security;
alter table public.invites enable row level security;
revoke all on public.app_owners, public.invites from anon, authenticated;

-- The earliest account owns the app.
insert into public.app_owners (user_id)
select id from auth.users order by created_at limit 1
on conflict do nothing;

create function public.invite_hash(p_token text)
returns bytea
language sql
immutable
set search_path = ''
as $$ select sha256(convert_to(coalesce(p_token, ''), 'UTF8')) $$;

-- Runs before every new account. Needs a usable invite unless this is the first account.
create function public.enforce_invite()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_token text := nullif(btrim(coalesce(new.raw_user_meta_data ->> 'invite', '')), '');
  v_id uuid;
begin
  -- one sign-up at a time, so two "first" accounts cannot both skip the invite
  perform pg_advisory_xact_lock(hashtext('budgetbook.sign_up'));

  if not exists (select 1 from auth.users) then
    insert into public.app_owners (user_id) values (new.id) on conflict do nothing;
    -- a link that came along is spent all the same, so it cannot make a second account
    if v_token is not null then
      update public.invites set used_at = now(), used_by = new.id, used_username = split_part(new.email, '@', 1)
       where token_hash = public.invite_hash(v_token) and used_at is null;
    end if;
    new.raw_user_meta_data := coalesce(new.raw_user_meta_data, '{}'::jsonb) - 'invite';
    return new;
  end if;

  -- Only accounts made through Supabase Auth (the sign-up screen or its API), which
  -- connects as supabase_auth_admin, need an invite. Rows a project admin adds by hand
  -- in SQL do not, unless budgetbook.enforce_invite is on (the database tests set it).
  if session_user <> 'supabase_auth_admin'
     and coalesce(current_setting('budgetbook.enforce_invite', true), '') <> 'on' then
    return new;
  end if;

  if v_token is null then
    raise exception 'BB_INVITE_REQUIRED: an invite link is needed to create an account'
      using errcode = 'P0001';
  end if;

  -- Claims the invite. A concurrent second claim waits on the row lock, then sees used_at set.
  update public.invites
     set used_at = now(),
         used_by = new.id,
         used_username = split_part(new.email, '@', 1)
   where token_hash = public.invite_hash(v_token)
     and used_at is null
     and revoked_at is null
     and expires_at > now()
  returning id into v_id;

  if v_id is null then
    raise exception 'BB_INVITE_USED: this invite link was already used, expired or was cancelled'
      using errcode = 'P0001';
  end if;

  new.raw_user_meta_data := new.raw_user_meta_data - 'invite';
  return new;
end;
$$;

create trigger enforce_invite_on_sign_up
  before insert on auth.users
  for each row execute function public.enforce_invite();

create function public.is_app_owner()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$ select exists (select 1 from public.app_owners where user_id = auth.uid()) $$;

-- For the sign-up screen, before the person fills in the form. Says nothing about
-- anyone's account: open (no accounts yet), valid, used, expired, cancelled, unknown, required.
create function public.invite_check(p_token text)
returns text
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v public.invites;
begin
  if not exists (select 1 from auth.users) then return 'open'; end if;
  if nullif(btrim(coalesce(p_token, '')), '') is null then return 'required'; end if;
  select * into v from public.invites where token_hash = public.invite_hash(btrim(p_token));
  if not found then return 'unknown'; end if;
  if v.used_at is not null then return 'used'; end if;
  if v.revoked_at is not null then return 'cancelled'; end if;
  if v.expires_at <= now() then return 'expired'; end if;
  return 'valid';
end;
$$;

-- Owner only. Returns the link's secret code; only its hash is kept.
create function public.invite_create(p_note text, p_days int)
returns text
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_token text := replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', '');
begin
  if not public.is_app_owner() then
    raise exception 'Only the app owner can make invite links' using errcode = '42501';
  end if;
  if p_days is null or p_days < 1 or p_days > 30 then
    raise exception 'An invite link lasts 1 to 30 days' using errcode = '22023';
  end if;
  if (select count(*) from public.invites
       where used_at is null and revoked_at is null and expires_at > now()) >= 20 then
    raise exception 'You have 20 unused invite links. Cancel some before making more.' using errcode = '54000';
  end if;

  insert into public.invites (token_hash, note, created_by, expires_at)
  values (public.invite_hash(v_token), nullif(left(btrim(coalesce(p_note, '')), 60), ''), auth.uid(),
          now() + make_interval(days => p_days));
  return v_token;
end;
$$;

-- Server only (service role key, or the SQL editor): makes a link without signing in
-- as the owner. The end-to-end tests use it, and it is a way in if the owner's
-- account is ever lost.
create function public.invite_create_admin(p_note text, p_days int)
returns text
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_token text := replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', '');
begin
  if p_days is null or p_days < 1 or p_days > 30 then
    raise exception 'An invite link lasts 1 to 30 days' using errcode = '22023';
  end if;
  insert into public.invites (token_hash, note, created_by, expires_at)
  values (public.invite_hash(v_token), nullif(left(btrim(coalesce(p_note, '')), 60), ''), null,
          now() + make_interval(days => p_days));
  return v_token;
end;
$$;

create function public.invite_list()
returns table (id uuid, note text, created_at timestamptz, expires_at timestamptz,
               used_at timestamptz, used_username text, revoked_at timestamptz, status text)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not public.is_app_owner() then
    raise exception 'Only the app owner can see invite links' using errcode = '42501';
  end if;
  return query
    select i.id, i.note, i.created_at, i.expires_at, i.used_at, i.used_username, i.revoked_at,
           case when i.used_at is not null then 'used'
                when i.revoked_at is not null then 'cancelled'
                when i.expires_at <= now() then 'expired'
                else 'valid' end
      from public.invites i
     order by i.created_at desc
     limit 100;
end;
$$;

create function public.invite_revoke(p_id uuid)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
begin
  if not public.is_app_owner() then
    raise exception 'Only the app owner can cancel invite links' using errcode = '42501';
  end if;
  update public.invites set revoked_at = now()
   where id = p_id and used_at is null and revoked_at is null;
end;
$$;

revoke all on function public.invite_hash(text), public.enforce_invite(), public.is_app_owner(),
  public.invite_check(text), public.invite_create(text, int), public.invite_create_admin(text, int),
  public.invite_list(), public.invite_revoke(uuid) from public, anon, authenticated;

grant execute on function public.invite_check(text) to anon, authenticated;
grant execute on function public.is_app_owner(), public.invite_create(text, int),
  public.invite_list(), public.invite_revoke(uuid) to authenticated;
grant execute on function public.invite_create_admin(text, int) to service_role;
