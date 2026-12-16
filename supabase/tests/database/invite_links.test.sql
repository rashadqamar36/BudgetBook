-- One-time invite links: a link makes exactly one account, then stops working.
-- Run with:  pnpm db:test   (supabase test db)
--
-- Sign-ups through Supabase Auth reach the database as supabase_auth_admin. The
-- attempts below act like them by turning on budgetbook.enforce_invite. Each
-- attempt's outcome is written to a temp table and checked afterwards.
begin;
create extension if not exists pgtap with schema extensions;
set search_path = public, extensions;

select plan(15);

-- The owner: on a fresh database the earliest account is the owner. If the
-- project already had users when the migration ran, the earliest of those is.
insert into auth.users (id, email, aud, role, instance_id, created_at)
values ('0aaaaaaa-0000-4000-8000-000000000001', 'owner@test.local', 'authenticated', 'authenticated',
        '00000000-0000-0000-0000-000000000000', '2000-01-01');
delete from public.app_owners;
insert into public.app_owners (user_id) values ('0aaaaaaa-0000-4000-8000-000000000001');

create temp table attempts (email text primary key, outcome text);

create function pg_temp.try_sign_up(p_email text, p_invite text) returns void language plpgsql as $$
begin
  insert into auth.users (id, email, aud, role, instance_id, raw_user_meta_data)
  values (gen_random_uuid(), p_email, 'authenticated', 'authenticated', '00000000-0000-0000-0000-000000000000',
          case when p_invite is null then '{}'::jsonb else jsonb_build_object('invite', p_invite, 'username', split_part(p_email, '@', 1)) end);
  insert into attempts values (p_email, 'ok');
exception when others then
  insert into attempts values (p_email, sqlerrm);
end;
$$;

-- Owner makes links.
select set_config('request.jwt.claims', '{"sub":"0aaaaaaa-0000-4000-8000-000000000001","role":"authenticated"}', true);
set local role authenticated;
select ok(public.is_app_owner(), 'the earliest account is the owner');
select public.invite_create('Ali', 3) as tok_ali \gset
select public.invite_create('Cancelled', 3) as tok_cancel \gset
select public.invite_create('Old', 1) as tok_old \gset
select is(length(:'tok_ali'), 64, 'an invite code is 64 random hex characters');
select throws_ok($$ select public.invite_create('x', 31) $$, '22023', null, 'a link lasts at most 30 days');
select public.invite_revoke((select id from public.invite_list() where note = 'Cancelled'));
reset role;
update public.invites set expires_at = now() - interval '1 second' where note = 'Old';

select is(public.invite_check(:'tok_ali'), 'valid', 'a fresh link checks as valid');
select is(public.invite_check(null), 'required', 'with no link the sign-up screen says one is needed');

-- Sign-ups, as Supabase Auth makes them.
set local budgetbook.enforce_invite = on;
select pg_temp.try_sign_up('nolink@users.budgetbook.invalid', null);
select pg_temp.try_sign_up('ali@users.budgetbook.invalid', :'tok_ali');
select pg_temp.try_sign_up('friend@users.budgetbook.invalid', :'tok_ali');
select pg_temp.try_sign_up('c@users.budgetbook.invalid', :'tok_cancel');
select pg_temp.try_sign_up('o@users.budgetbook.invalid', :'tok_old');
select pg_temp.try_sign_up('fake@users.budgetbook.invalid', 'not-a-real-code');
set local budgetbook.enforce_invite = off;

select matches((select outcome from attempts where email like 'nolink%'), 'BB_INVITE_REQUIRED', 'no account without an invite link');
select is((select outcome from attempts where email like 'ali%'), 'ok', 'the invited person can make an account');
select matches((select outcome from attempts where email like 'friend%'), 'BB_INVITE_USED', 'a forwarded link no longer works');
select matches((select outcome from attempts where email like 'c@%'), 'BB_INVITE_USED', 'a cancelled link does not work');
select matches((select outcome from attempts where email like 'o@%'), 'BB_INVITE_USED', 'an expired link does not work');
select matches((select outcome from attempts where email like 'fake%'), 'BB_INVITE_USED', 'a made-up code does not work');
select is((select raw_user_meta_data ? 'invite' from auth.users where email like 'ali%'), false, 'the code is not kept on the account');
select is(public.invite_check(:'tok_ali'), 'used', 'a used link checks as used');

-- Other users cannot make or see links.
select set_config('request.jwt.claims',
  json_build_object('sub', (select id from auth.users where email like 'ali%'), 'role', 'authenticated')::text, true);
set local role authenticated;
select throws_ok($$ select public.invite_create('x', 3) $$, '42501', null, 'only the owner can make invite links');

select throws_ok($$ select public.invite_create_admin('x', 3) $$, '42501', null, 'signed-in users cannot use the server-only maker');

select * from finish();
rollback;
