-- Isolated Guided Opening Acts checks. Synthetic users only. Not production.
\set ON_ERROR_STOP on

create schema if not exists auth;
create schema if not exists private;

do $$
begin
  if not exists (select 1 from pg_catalog.pg_roles where rolname = 'authenticated') then
    create role authenticated nologin;
  end if;
  if not exists (select 1 from pg_catalog.pg_roles where rolname = 'anon') then
    create role anon nologin;
  end if;
end
$$;

create table if not exists auth.users (
  id uuid primary key,
  email text
);

create or replace function auth.uid()
returns uuid
language sql
stable
as $$
  select nullif(pg_catalog.current_setting('request.jwt.claim.sub', true), '')::uuid
$$;

grant usage on schema auth, public to anon, authenticated;
grant execute on function auth.uid() to anon, authenticated;
revoke all on schema private from public, anon;
grant usage on schema private to authenticated;

create table if not exists public.profile_blocks (
  id uuid primary key default gen_random_uuid(),
  blocker_id uuid not null references auth.users(id) on delete cascade,
  blocked_id uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  unique (blocker_id, blocked_id)
);

create table if not exists public.profile_matches (
  id uuid primary key default gen_random_uuid(),
  member_low uuid not null references auth.users(id) on delete cascade,
  member_high uuid not null references auth.users(id) on delete cascade,
  status text not null default 'active',
  created_at timestamptz not null default now(),
  ended_at timestamptz,
  check (member_low < member_high)
);

create table if not exists public.conversations (
  id uuid primary key default gen_random_uuid(),
  match_id uuid not null unique references public.profile_matches(id) on delete cascade,
  created_at timestamptz not null default now()
);

create table if not exists public.messages (
  id uuid primary key default gen_random_uuid(),
  conversation_id uuid not null references public.conversations(id) on delete cascade,
  sender_id uuid not null references auth.users(id) on delete cascade,
  body text not null,
  created_at timestamptz not null default now()
);

create table if not exists public.staff_roles (
  user_id uuid primary key references auth.users(id),
  role text not null,
  is_active boolean not null default true
);

create or replace function private.joyheart_account_can_hold_staff(p_user_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$ select true $$;

create or replace function private.joyheart_member_in_active_conversation(p_conversation_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.conversations c
    join public.profile_matches m on m.id = c.match_id
    where c.id = p_conversation_id
      and m.status = 'active'
      and (select auth.uid()) in (m.member_low, m.member_high)
      and not exists (
        select 1
        from public.profile_blocks b
        where (b.blocker_id = (select auth.uid()) and b.blocked_id = case
            when m.member_low = (select auth.uid()) then m.member_high else m.member_low end)
           or (b.blocker_id = case
            when m.member_low = (select auth.uid()) then m.member_high else m.member_low end
            and b.blocked_id = (select auth.uid()))
      )
  );
$$;

create or replace function private.joyheart_current_staff_role()
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select assignment.role
  from public.staff_roles assignment
  where assignment.user_id = auth.uid()
    and assignment.is_active is true
    and assignment.role in ('moderator', 'admin', 'super_admin')
    and private.joyheart_account_can_hold_staff(assignment.user_id);
$$;

create or replace function public.joyheart_current_staff_role()
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select private.joyheart_current_staff_role();
$$;

alter function private.joyheart_member_in_active_conversation(uuid) owner to postgres;
alter function private.joyheart_current_staff_role() owner to postgres;
alter function public.joyheart_current_staff_role() owner to postgres;
revoke all on function private.joyheart_member_in_active_conversation(uuid) from public, anon;
grant execute on function private.joyheart_member_in_active_conversation(uuid) to authenticated;
revoke all on function private.joyheart_current_staff_role() from public, anon, authenticated;
revoke all on function public.joyheart_current_staff_role() from public, anon;
grant execute on function public.joyheart_current_staff_role() to authenticated;

insert into auth.users(id) values
  ('11111111-1111-4111-8111-111111111111'),
  ('22222222-2222-4222-8222-222222222222'),
  ('33333333-3333-4333-8333-333333333333'),
  ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'),
  ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'),
  ('cccccccc-cccc-4ccc-8ccc-cccccccccccc')
on conflict do nothing;

insert into public.staff_roles(user_id, role) values
  ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'moderator'),
  ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 'admin'),
  ('cccccccc-cccc-4ccc-8ccc-cccccccccccc', 'super_admin')
on conflict do nothing;

insert into public.profile_matches(id, member_low, member_high, status)
values ('44444444-4444-4444-8444-444444444444', '11111111-1111-4111-8111-111111111111', '22222222-2222-4222-8222-222222222222', 'active')
on conflict do nothing;

insert into public.conversations(id, match_id)
values ('55555555-5555-4555-8555-555555555555', '44444444-4444-4444-8444-444444444444')
on conflict do nothing;

insert into public.messages(id, conversation_id, sender_id, body)
values ('66666666-6666-4666-8666-666666666666', '55555555-5555-4555-8555-555555555555', '11111111-1111-4111-8111-111111111111', 'hello')
on conflict do nothing;

create table if not exists public.opening_probe (
  step text primary key,
  opening_id uuid,
  revealed_at timestamptz
);
grant select, insert, update, delete on public.opening_probe to authenticated;

\ir ../migrations/20261218180000_joyheart_guided_opening_acts.sql

reset role;
select set_config('request.jwt.claim.sub', '11111111-1111-4111-8111-111111111111', false);
set role authenticated;

insert into public.opening_probe(step, opening_id)
values ('spark', public.joyheart_begin_opening('55555555-5555-4555-8555-555555555555', 'quick_spark'));

insert into public.opening_probe(step, opening_id)
select 'prompt', id from public.opening_prompts where mode = 'quick_spark' and is_active is true order by sort_order limit 1;

select public.joyheart_choose_opening_prompt(
  (select opening_id from public.opening_probe where step = 'spark'),
  (select opening_id from public.opening_probe where step = 'prompt')
);

select public.joyheart_save_opening_answer(
  (select opening_id from public.opening_probe where step = 'spark'),
  'Amina likes quiet mornings and warm tea.',
  false
);

select public.joyheart_save_opening_answer(
  (select opening_id from public.opening_probe where step = 'spark'),
  'Amina likes quiet mornings and warm tea.',
  true
);

do $$
declare
  v_count integer;
  v_state jsonb;
begin
  select count(*) into v_count from public.match_opening_responses
  where answer_body = 'Amina likes quiet mornings and warm tea.';
  if v_count <> 1 then raise exception 'participant could not read their own answer'; end if;
  v_state := public.joyheart_opening_state('55555555-5555-4555-8555-555555555555');
  if v_state->0->>'my_answer' <> 'Amina likes quiet mornings and warm tea.' then
    raise exception 'state hid the caller answer';
  end if;
  if (v_state->0->>'mine_submitted')::boolean is not true then
    raise exception 'state did not record the caller submission';
  end if;
  if coalesce(v_state->0->>'partner_answer', '') <> '' then
    raise exception 'state exposed a partner answer before reveal';
  end if;
end
$$;

do $$
begin
  perform public.joyheart_save_opening_answer(
    (select opening_id from public.opening_probe where step = 'spark'),
    repeat('a', 601),
    true
  );
  raise exception 'quick spark accepted an answer over 600 characters';
exception
  when others then
    if sqlstate <> '22023' then raise; end if;
end
$$;

do $$
begin
  perform public.joyheart_reveal_opening((select opening_id from public.opening_probe where step = 'spark'));
  raise exception 'reveal succeeded with one answer';
exception
  when others then
    if sqlstate <> '42501' then raise; end if;
    if sqlerrm ilike '%warm tea%' or sqlerrm ilike '%handwritten%' then
      raise exception 'reveal error leaked an answer';
    end if;
end
$$;

reset role;
select set_config('request.jwt.claim.sub', '22222222-2222-4222-8222-222222222222', false);
set role authenticated;

do $$
declare
  v_count integer;
  v_state jsonb;
begin
  select count(*) into v_count from public.match_opening_responses
  where answer_body = 'Amina likes quiet mornings and warm tea.';
  if v_count <> 0 then raise exception 'partner read the answer before reveal'; end if;
  v_state := public.joyheart_opening_state('55555555-5555-4555-8555-555555555555');
  if position('warm tea' in v_state::text) > 0 then
    raise exception 'state payload leaked the partner answer';
  end if;
  if (v_state->0->>'partner_submitted')::boolean is not true then
    raise exception 'state hid that the partner had submitted';
  end if;
  if coalesce(v_state->0->>'partner_answer', '') <> '' then
    raise exception 'state returned partner answer text before reveal';
  end if;
end
$$;

select public.joyheart_save_opening_answer(
  (select opening_id from public.opening_probe where step = 'spark'),
  'Jonah likes evening walks and handwritten notes.',
  true
);

reset role;
select set_config('request.jwt.claim.sub', '33333333-3333-4333-8333-333333333333', false);
set role authenticated;

do $$
declare v_count integer;
begin
  select count(*) into v_count from public.match_opening_responses;
  if v_count <> 0 then raise exception 'outsider read an opening answer'; end if;
  select count(*) into v_count from public.match_openings;
  if v_count <> 0 then raise exception 'outsider read an opening'; end if;
  begin
    perform public.joyheart_opening_state('55555555-5555-4555-8555-555555555555');
    raise exception 'outsider read opening state';
  exception
    when others then
      if sqlstate <> '42501' then raise; end if;
      if sqlerrm ilike '%warm tea%' or sqlerrm ilike '%handwritten%' then
        raise exception 'outsider error leaked an answer';
      end if;
  end;
end
$$;

reset role;
select set_config('request.jwt.claim.sub', '11111111-1111-4111-8111-111111111111', false);
set role authenticated;

select public.joyheart_reveal_opening((select opening_id from public.opening_probe where step = 'spark'));

update public.opening_probe
set revealed_at = (select revealed_at from public.match_openings where id = opening_probe.opening_id)
where step = 'spark';

select public.joyheart_reveal_opening((select opening_id from public.opening_probe where step = 'spark'));

do $$
declare
  v_state jsonb;
  v_seen timestamptz;
  v_count integer;
begin
  select revealed_at into v_seen from public.opening_probe where step = 'spark';
  if v_seen is null then raise exception 'reveal did not set revealed_at'; end if;
  if (select revealed_at from public.match_openings where id = (select opening_id from public.opening_probe where step = 'spark')) <> v_seen then
    raise exception 'duplicate reveal changed revealed_at';
  end if;
  select count(*) into v_count from public.match_opening_responses
  where answer_body in ('Amina likes quiet mornings and warm tea.', 'Jonah likes evening walks and handwritten notes.');
  if v_count <> 2 then raise exception 'participant could not read both answers after reveal'; end if;
  v_state := public.joyheart_opening_state('55555555-5555-4555-8555-555555555555');
  if v_state->0->>'partner_answer' <> 'Jonah likes evening walks and handwritten notes.' then
    raise exception 'state hid the partner answer after reveal';
  end if;
end
$$;

reset role;
grant update on public.match_openings to authenticated;
select set_config('request.jwt.claim.sub', '11111111-1111-4111-8111-111111111111', false);
set role authenticated;
do $$
declare v_seen timestamptz;
begin
  select revealed_at into v_seen from public.match_openings
  where id = (select opening_id from public.opening_probe where step = 'spark');
  begin
    update public.match_openings
    set revealed_at = pg_catalog.now() + interval '1 day', status = 'revealed'
    where id = (select opening_id from public.opening_probe where step = 'spark');
  exception
    when insufficient_privilege then null;
  end;
  if (select revealed_at from public.match_openings where id = (select opening_id from public.opening_probe where step = 'spark')) <> v_seen then
    raise exception 'client changed revealed_at';
  end if;
end
$$;
reset role;
revoke update on public.match_openings from authenticated;
select set_config('joyheart.opening_write', 'off', true);

reset role;
do $$
begin
  update public.match_openings
  set status = 'exited', revealed_at = null
  where id = (select opening_id from public.opening_probe where step = 'spark');
  raise exception 'direct status update bypassed the guard';
exception
  when insufficient_privilege then null;
end
$$;

do $$
declare v_body text; v_count integer;
begin
  select body into v_body from public.messages where id = '66666666-6666-4666-8666-666666666666';
  if v_body <> 'hello' then raise exception 'opening changed a message'; end if;
  select count(*) into v_count from public.messages;
  if v_count <> 1 then raise exception 'opening created a message'; end if;
  select count(*) into v_count from public.opening_prompts where is_active is true and title = 'Inactive example';
  if v_count <> 0 then raise exception 'inactive example was seeded active'; end if;
end
$$;

reset role;
select set_config('request.jwt.claim.sub', '11111111-1111-4111-8111-111111111111', false);
set role authenticated;

do $$
declare v_count integer;
begin
  select count(*) into v_count from public.opening_prompts where title = 'Inactive example';
  if v_count <> 0 then raise exception 'member could read an inactive prompt'; end if;
end
$$;

reset role;
select set_config('request.jwt.claim.sub', 'cccccccc-cccc-4ccc-8ccc-cccccccccccc', false);
set role authenticated;
do $$
declare v_count integer;
begin
  select count(*) into v_count from public.opening_prompts where title = 'Inactive example';
  if v_count <> 1 then raise exception 'super admin could not read an inactive prompt'; end if;
end
$$;

reset role;
select set_config('request.jwt.claim.sub', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', false);
set role authenticated;
do $$
begin
  perform public.joyheart_save_opening_prompt(null, 'personality', 'quick_spark', 'Moderator edit', 'This should never be stored by a moderator.', null, null, 'light', 2, 1, false);
  raise exception 'moderator saved a prompt';
exception
  when others then
    if sqlstate <> '42501' then raise; end if;
end
$$;

reset role;
select set_config('request.jwt.claim.sub', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', false);
set role authenticated;
do $$
begin
  perform public.joyheart_save_opening_prompt(null, 'personality', 'quick_spark', 'Admin activation', 'An admin must not activate a new prompt alone.', null, null, 'light', 2, 2, true);
  raise exception 'admin activated a prompt';
exception
  when others then
    if sqlstate <> '42501' then raise; end if;
end
$$;

select public.joyheart_save_opening_prompt(null, 'personality', 'quick_spark', 'Admin draft', 'An admin can store a prompt while it stays inactive.', null, null, 'light', 2, 3, false);

reset role;
select set_config('request.jwt.claim.sub', 'cccccccc-cccc-4ccc-8ccc-cccccccccccc', false);
set role authenticated;
select public.joyheart_save_opening_prompt(
  (select id from public.opening_prompts where title = 'Admin draft'),
  'personality', 'quick_spark', 'Admin draft', 'An admin can store a prompt while it stays inactive.', null, null, 'light', 2, 3, true
);

reset role;
select set_config('request.jwt.claim.sub', '11111111-1111-4111-8111-111111111111', false);
set role authenticated;
do $$
declare v_count integer;
begin
  select count(*) into v_count from public.opening_prompts where title = 'Admin draft' and is_active is true;
  if v_count <> 1 then raise exception 'super admin activation was not visible to a member'; end if;
  select count(*) into v_count from public.match_openings where status in ('choosing', 'answering');
  if v_count <> 0 then raise exception 'a revealed opening still counted as open'; end if;
end
$$;

reset role;
select set_config('request.jwt.claim.sub', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', false);
set role authenticated;
do $$
declare v_count integer;
begin
  select count(*) into v_count from public.opening_prompts where title in ('Inactive example', 'Admin draft');
  if v_count <> 2 then raise exception 'moderator could not read staff prompts'; end if;
end
$$;
reset role;
grant update on public.opening_prompts to authenticated;
select set_config('request.jwt.claim.sub', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', false);
set role authenticated;
do $$
begin
  update public.opening_prompts set title = 'Moderator rewrite' where title = 'Inactive example';
exception
  when insufficient_privilege then null;
end
$$;
reset role;
revoke update on public.opening_prompts from authenticated;
do $$
begin
  if exists (select 1 from public.opening_prompts where title = 'Moderator rewrite') then
    raise exception 'moderator rewrote a prompt';
  end if;
end
$$;

select set_config('request.jwt.claim.sub', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', false);
set role authenticated;
do $$
begin
  perform public.joyheart_save_opening_prompt(
    (select id from public.opening_prompts where title = 'Admin draft'),
    'personality', 'quick_spark', 'Admin draft', 'An admin can store a prompt while it stays inactive.', null, null, 'light', 2, 3, false
  );
  raise exception 'admin deactivated a prompt';
exception
  when others then
    if sqlstate <> '42501' then raise; end if;
end
$$;
select public.joyheart_save_opening_prompt(
  (select id from public.opening_prompts where title = 'Admin draft'),
  'personality', 'quick_spark', 'Admin draft', 'An admin may edit the words while the prompt stays active.', null, null, 'light', 2, 3, true
);
reset role;
do $$
begin
  if not exists (
    select 1 from public.opening_prompts
    where title = 'Admin draft' and is_active is true and question = 'An admin may edit the words while the prompt stays active.'
  ) then
    raise exception 'admin could not edit an active prompt without changing its flag';
  end if;
end
$$;
select set_config('request.jwt.claim.sub', 'cccccccc-cccc-4ccc-8ccc-cccccccccccc', false);
set role authenticated;
select public.joyheart_save_opening_prompt(
  (select id from public.opening_prompts where title = 'Admin draft'),
  'personality', 'quick_spark', 'Admin draft', 'An admin may edit the words while the prompt stays active.', null, null, 'light', 2, 3, false
);
reset role;
select set_config('request.jwt.claim.sub', '11111111-1111-4111-8111-111111111111', false);
set role authenticated;
do $$
begin
  if exists (select 1 from public.opening_prompts where title = 'Admin draft' and is_active is true) then
    raise exception 'member still saw a prompt a super admin deactivated';
  end if;
end
$$;
reset role;
select set_config('request.jwt.claim.sub', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', false);
set role authenticated;
do $$
begin
  if not exists (select 1 from public.opening_prompts where title = 'Admin draft' and is_active is false) then
    raise exception 'moderator could not see a deactivated prompt';
  end if;
end
$$;

reset role;
select set_config('request.jwt.claim.sub', '11111111-1111-4111-8111-111111111111', false);
set role authenticated;

insert into public.opening_probe(step, opening_id)
values ('replace', public.joyheart_begin_opening('55555555-5555-4555-8555-555555555555', 'deep_dive'));

select public.joyheart_choose_opening_prompt(
  (select opening_id from public.opening_probe where step = 'replace'),
  (select id from public.opening_prompts where mode = 'deep_dive' and is_active is true order by sort_order limit 1)
);
select public.joyheart_save_opening_answer(
  (select opening_id from public.opening_probe where step = 'replace'),
  'A private deep answer that must not leak.',
  true
);

insert into public.opening_probe(step, opening_id)
values ('replaced', public.joyheart_begin_opening('55555555-5555-4555-8555-555555555555', 'quick_spark'));

do $$
declare v_status text; v_count integer;
begin
  select status into v_status from public.match_openings where id = (select opening_id from public.opening_probe where step = 'replace');
  if v_status <> 'skipped' or (select revealed_at from public.match_openings where id = (select opening_id from public.opening_probe where step = 'replace')) is not null then
    raise exception 'replace revealed or kept the previous opening';
  end if;
  select count(*) into v_count from public.match_openings where status in ('choosing', 'answering');
  if v_count <> 1 then raise exception 'replace left more than one open opening'; end if;
end
$$;

reset role;
select set_config('request.jwt.claim.sub', '22222222-2222-4222-8222-222222222222', false);
set role authenticated;
do $$
declare v_count integer; v_state jsonb;
begin
  select count(*) into v_count from public.match_opening_responses where answer_body = 'A private deep answer that must not leak.';
  if v_count <> 0 then raise exception 'replace leaked the previous answer'; end if;
  v_state := public.joyheart_opening_state('55555555-5555-4555-8555-555555555555');
  if position('must not leak' in v_state::text) > 0 then raise exception 'state leaked a replaced answer'; end if;
end
$$;

select public.joyheart_skip_opening((select opening_id from public.opening_probe where step = 'replaced'));
do $$
declare v_status text; v_state jsonb;
begin
  select status into v_status from public.match_openings where id = (select opening_id from public.opening_probe where step = 'replaced');
  if v_status <> 'skipped' or (select revealed_at from public.match_openings where id = (select opening_id from public.opening_probe where step = 'replaced')) is not null then
    raise exception 'skip revealed the opening';
  end if;
  v_state := public.joyheart_opening_state('55555555-5555-4555-8555-555555555555');
  if position('must not leak' in v_state::text) > 0 or position('private deep' in v_state::text) > 0 then
    raise exception 'skip revealed the other answer';
  end if;
end
$$;

reset role;
select set_config('request.jwt.claim.sub', '11111111-1111-4111-8111-111111111111', false);
set role authenticated;
insert into public.opening_probe(step, opening_id)
values ('exit', public.joyheart_begin_opening('55555555-5555-4555-8555-555555555555', 'quick_spark'));
select public.joyheart_choose_opening_prompt(
  (select opening_id from public.opening_probe where step = 'exit'),
  (select id from public.opening_prompts where mode = 'quick_spark' and is_active is true and title <> 'Admin draft' order by sort_order limit 1)
);
select public.joyheart_save_opening_answer((select opening_id from public.opening_probe where step = 'exit'), 'An exited answer stays private.', true);
select public.joyheart_exit_opening((select opening_id from public.opening_probe where step = 'exit'));

reset role;
select set_config('request.jwt.claim.sub', '22222222-2222-4222-8222-222222222222', false);
set role authenticated;
do $$
declare v_count integer; v_state jsonb;
begin
  select count(*) into v_count from public.match_opening_responses where answer_body = 'An exited answer stays private.';
  if v_count <> 0 then raise exception 'exit leaked an answer'; end if;
  if (select status from public.match_openings where id = (select opening_id from public.opening_probe where step = 'exit')) <> 'exited' then
    raise exception 'exit did not close the opening';
  end if;
  v_state := public.joyheart_opening_state('55555555-5555-4555-8555-555555555555');
  if position('exited answer stays private' in v_state::text) > 0 then
    raise exception 'exit state revealed the other answer';
  end if;
end
$$;

reset role;
select set_config('request.jwt.claim.sub', '11111111-1111-4111-8111-111111111111', false);
set role authenticated;
insert into public.opening_probe(step, opening_id)
values ('blocked', public.joyheart_begin_opening('55555555-5555-4555-8555-555555555555', 'quick_spark'));
select public.joyheart_choose_opening_prompt(
  (select opening_id from public.opening_probe where step = 'blocked'),
  (select id from public.opening_prompts where mode = 'quick_spark' and is_active is true and title <> 'Admin draft' order by sort_order limit 1)
);
select public.joyheart_save_opening_answer((select opening_id from public.opening_probe where step = 'blocked'), 'Block must hide warm tea from the race.', true);

reset role;
select set_config('request.jwt.claim.sub', '22222222-2222-4222-8222-222222222222', false);
set role authenticated;
select public.joyheart_save_opening_answer((select opening_id from public.opening_probe where step = 'blocked'), 'Block must hide handwritten notes from the race.', true);

reset role;
insert into public.profile_blocks(blocker_id, blocked_id)
values ('11111111-1111-4111-8111-111111111111', '22222222-2222-4222-8222-222222222222');

select set_config('request.jwt.claim.sub', '11111111-1111-4111-8111-111111111111', false);
set role authenticated;
do $$
begin
  perform public.joyheart_reveal_opening((select opening_id from public.opening_probe where step = 'blocked'));
  raise exception 'blocked reveal succeeded';
exception
  when others then
    if sqlstate <> '42501' then raise; end if;
    if sqlerrm ilike '%warm tea%' or sqlerrm ilike '%handwritten%' or sqlerrm ilike '%Block must hide%' then
      raise exception 'blocked reveal leaked an answer';
    end if;
end
$$;

reset role;
do $$
declare v_count integer;
begin
  if (select revealed_at from public.match_openings where id = (select opening_id from public.opening_probe where step = 'blocked')) is not null then
    raise exception 'blocked reveal set revealed_at';
  end if;
  select count(*) into v_count from public.messages;
  if v_count <> 1 then raise exception 'block handling changed messages'; end if;
end
$$;

reset role;
select set_config('request.jwt.claim.sub', '11111111-1111-4111-8111-111111111111', false);
set role authenticated;
do $$
declare v_count integer;
begin
  select count(*) into v_count from public.match_opening_responses;
  if v_count <> 0 then raise exception 'blocked member still read opening answers'; end if;
  select count(*) into v_count from public.match_openings where id = (select opening_id from public.opening_probe where step = 'spark');
  if v_count <> 0 then raise exception 'an older revealed opening bypassed a later block'; end if;
end
$$;

reset role;
delete from public.profile_blocks;
update public.profile_matches set status = 'unmatched' where id = '44444444-4444-4444-8444-444444444444';
select set_config('request.jwt.claim.sub', '22222222-2222-4222-8222-222222222222', false);
set role authenticated;
do $$
declare v_count integer;
begin
  select count(*) into v_count from public.match_opening_responses;
  if v_count <> 0 then raise exception 'unmatched member read an answer'; end if;
  begin
    perform public.joyheart_reveal_opening((select opening_id from public.opening_probe where step = 'blocked'));
    raise exception 'unmatched reveal succeeded';
  exception
    when others then
      if sqlstate <> '42501' then raise; end if;
  end;
  if (select revealed_at from public.match_openings where id = (select opening_id from public.opening_probe where step = 'blocked')) is not null then
    raise exception 'unmatched reveal set revealed_at';
  end if;
end
$$;

reset role;
do $$
begin
  if (select revealed_at from public.match_openings where id = (select opening_id from public.opening_probe where step = 'blocked')) is not null then
    raise exception 'unmatched reveal stored revealed_at';
  end if;
  if (select status from public.match_openings where id = (select opening_id from public.opening_probe where step = 'spark')) <> 'revealed' then
    raise exception 'completed opening was lost';
  end if;
end
$$;

reset role;
set role anon;
do $$
begin
  perform public.joyheart_opening_state('55555555-5555-4555-8555-555555555555');
  raise exception 'anonymous opening state succeeded';
exception
  when insufficient_privilege then null;
end
$$;

reset role;
do $$
declare v_count integer;
begin
  select count(*) into v_count from pg_publication_rel pr
  join pg_class c on c.oid = pr.prrelid
  where c.relname in ('match_openings', 'match_opening_responses', 'opening_prompts');
  if v_count <> 0 then raise exception 'opening tables were added to a realtime publication'; end if;
end
$$;
