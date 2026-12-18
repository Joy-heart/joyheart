-- Isolated reaction and typing checks. Synthetic users only. Not production.
\set ON_ERROR_STOP on

create schema if not exists auth;
create schema if not exists private;
create schema if not exists realtime;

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
  email text,
  email_confirmed_at timestamptz,
  deleted_at timestamptz,
  banned_until timestamptz
);

create or replace function auth.uid()
returns uuid
language sql
stable
as $$
  select nullif(pg_catalog.current_setting('request.jwt.claim.sub', true), '')::uuid
$$;

create table if not exists realtime.messages (
  id uuid primary key default gen_random_uuid(),
  topic text,
  extension text,
  payload jsonb,
  event text,
  private boolean
);
-- Pre-existing managed table. Production already has both of these set.
-- The migration included below must not repeat or change them.
alter table realtime.messages enable row level security;
alter table realtime.messages force row level security;

create temporary table joyheart_realtime_baseline as
select c.oid, c.relrowsecurity, c.relforcerowsecurity, c.relowner
from pg_class c
join pg_namespace n on n.oid = c.relnamespace
where n.nspname = 'realtime' and c.relname = 'messages';

create or replace function realtime.topic()
returns text
language sql
stable
as $$
  select nullif(pg_catalog.current_setting('realtime.topic', true), '')
$$;

grant usage on schema auth, public, realtime to authenticated, anon;
grant execute on function auth.uid() to authenticated, anon;
grant execute on function realtime.topic() to authenticated, anon;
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
  created_at timestamptz not null default now(),
  last_message_at timestamptz
);

create table if not exists public.messages (
  id uuid primary key default gen_random_uuid(),
  conversation_id uuid not null references public.conversations(id) on delete cascade,
  sender_id uuid not null references auth.users(id) on delete cascade,
  body text not null,
  created_at timestamptz not null default now(),
  read_at timestamptz,
  reply_to_message_id uuid,
  edited_at timestamptz,
  deleted_at timestamptz
);

insert into auth.users(id) values
  ('11111111-1111-4111-8111-111111111111'),
  ('22222222-2222-4222-8222-222222222222'),
  ('33333333-3333-4333-8333-333333333333')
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

grant usage on schema public to authenticated;
\ir ../migrations/20261218160000_joyheart_message_reactions_and_typing.sql

do $$
declare
  baseline record;
  after_migration record;
begin
  select * into baseline from joyheart_realtime_baseline;
  if baseline.relrowsecurity is not true or baseline.relforcerowsecurity is not true then
    raise exception 'fixture did not start from an RLS-enabled managed realtime.messages table';
  end if;
  select c.oid, c.relrowsecurity, c.relforcerowsecurity, c.relowner
    into after_migration
  from pg_class c
  join pg_namespace n on n.oid = c.relnamespace
  where n.nspname = 'realtime' and c.relname = 'messages';
  if after_migration.oid is distinct from baseline.oid
     or after_migration.relrowsecurity is distinct from baseline.relrowsecurity
     or after_migration.relforcerowsecurity is distinct from baseline.relforcerowsecurity
     or after_migration.relowner is distinct from baseline.relowner then
    raise exception 'migration changed realtime.messages identity, RLS, or owner';
  end if;
end
$$;

grant select, insert on realtime.messages to authenticated;

reset role;
select set_config('request.jwt.claim.sub', '11111111-1111-4111-8111-111111111111', false);
set role authenticated;
insert into public.message_reactions(message_id, user_id, reaction, conversation_id)
values ('66666666-6666-4666-8666-666666666666', '11111111-1111-4111-8111-111111111111', 'heart', '99999999-9999-4999-8999-999999999999');

reset role;
do $$
declare
  v_conversation uuid;
  v_body text;
  v_count integer;
begin
  select conversation_id into v_conversation from public.message_reactions where user_id = '11111111-1111-4111-8111-111111111111';
  if v_conversation <> '55555555-5555-4555-8555-555555555555' then
    raise exception 'reaction kept a spoofed conversation';
  end if;
  select body into v_body from public.messages where id = '66666666-6666-4666-8666-666666666666';
  if v_body <> 'hello' then raise exception 'reaction changed the message'; end if;
  select count(*) into v_count from public.messages;
  if v_count <> 1 then raise exception 'typing or reaction created a message'; end if;
end
$$;

set role authenticated;

update public.message_reactions
set reaction = 'sad'
where message_id = '66666666-6666-4666-8666-666666666666'
  and user_id = '11111111-1111-4111-8111-111111111111';

do $$
declare v_count integer;
begin
  select count(*) into v_count from public.message_reactions where message_id = '66666666-6666-4666-8666-666666666666' and user_id = '11111111-1111-4111-8111-111111111111';
  if v_count <> 1 then raise exception 'member stored more than one reaction'; end if;
end
$$;

do $$
begin
  insert into public.message_reactions(message_id, user_id, reaction)
  values ('66666666-6666-4666-8666-666666666666', '11111111-1111-4111-8111-111111111111', 'up');
  raise exception 'duplicate reaction was inserted';
exception
  when unique_violation then null;
end
$$;

reset role;
select set_config('request.jwt.claim.sub', '22222222-2222-4222-8222-222222222222', false);
set role authenticated;
insert into public.message_reactions(message_id, user_id, reaction)
values ('66666666-6666-4666-8666-666666666666', '22222222-2222-4222-8222-222222222222', 'laugh');

do $$
declare v_count integer;
begin
  select count(*) into v_count from public.message_reactions where message_id = '66666666-6666-4666-8666-666666666666';
  if v_count <> 2 then raise exception 'the other participant could not see both reactions'; end if;
end
$$;

do $$
begin
  delete from public.message_reactions
  where message_id = '66666666-6666-4666-8666-666666666666'
    and user_id = '11111111-1111-4111-8111-111111111111';
  if found then raise exception 'participant deleted the other reaction'; end if;
end
$$;

reset role;
select set_config('request.jwt.claim.sub', '33333333-3333-4333-8333-333333333333', false);
set role authenticated;
do $$
begin
  insert into public.message_reactions(message_id, user_id, reaction)
  values ('66666666-6666-4666-8666-666666666666', '33333333-3333-4333-8333-333333333333', 'heart');
  raise exception 'outsider reaction was allowed';
exception
  when insufficient_privilege then null;
end
$$;

reset role;
insert into public.profile_blocks(blocker_id, blocked_id)
values ('11111111-1111-4111-8111-111111111111', '22222222-2222-4222-8222-222222222222');
select set_config('request.jwt.claim.sub', '22222222-2222-4222-8222-222222222222', false);
set role authenticated;
update public.message_reactions
set reaction = 'up'
where message_id = '66666666-6666-4666-8666-666666666666'
  and user_id = '22222222-2222-4222-8222-222222222222';
reset role;
do $$
declare v_reaction text;
begin
  select reaction into v_reaction from public.message_reactions
  where message_id = '66666666-6666-4666-8666-666666666666'
    and user_id = '22222222-2222-4222-8222-222222222222';
  if v_reaction is distinct from 'laugh' then raise exception 'blocked reaction was allowed'; end if;
end
$$;

reset role;
delete from public.profile_blocks;
update public.profile_matches set status = 'unmatched' where id = '44444444-4444-4444-8444-444444444444';
select set_config('request.jwt.claim.sub', '11111111-1111-4111-8111-111111111111', false);
set role authenticated;
update public.message_reactions set reaction = 'up'
where message_id = '66666666-6666-4666-8666-666666666666'
  and user_id = '11111111-1111-4111-8111-111111111111';
reset role;
do $$
declare v_reaction text;
begin
  select reaction into v_reaction from public.message_reactions
  where message_id = '66666666-6666-4666-8666-666666666666'
    and user_id = '11111111-1111-4111-8111-111111111111';
  if v_reaction is distinct from 'sad' then raise exception 'unmatched reaction change was allowed'; end if;
end
$$;

reset role;
update public.profile_matches set status = 'active' where id = '44444444-4444-4444-8444-444444444444';
update public.messages set deleted_at = pg_catalog.now() where id = '66666666-6666-4666-8666-666666666666';
do $$
declare v_count integer; v_body text;
begin
  select count(*) into v_count from public.message_reactions where message_id = '66666666-6666-4666-8666-666666666666';
  if v_count <> 0 then raise exception 'deleted message retained reactions'; end if;
  select body into v_body from public.messages where id = '66666666-6666-4666-8666-666666666666';
  if v_body <> 'hello' then raise exception 'clearing reactions changed the message body'; end if;
end
$$;

reset role;
select set_config('request.jwt.claim.sub', '11111111-1111-4111-8111-111111111111', false);
select set_config('realtime.topic', 'joyheart-typing:55555555-5555-4555-8555-555555555555', false);
set role authenticated;
insert into realtime.messages(topic, extension, payload, private)
values ('joyheart-typing:55555555-5555-4555-8555-555555555555', 'presence', '{"typing":true}'::jsonb, true);

do $$
begin
  insert into realtime.messages(topic, extension, payload, private)
  values ('joyheart-typing:55555555-5555-4555-8555-555555555555', 'broadcast', '{"typing":true}'::jsonb, true);
  raise exception 'broadcast typing was allowed';
exception
  when insufficient_privilege then null;
end
$$;

do $$
begin
  insert into realtime.messages(topic, extension, payload, private)
  values ('joyheart-typing:55555555-5555-4555-8555-555555555555', 'persistence', '{"typing":true}'::jsonb, true);
  raise exception 'stored typing was allowed';
exception
  when insufficient_privilege then null;
end
$$;

reset role;
select set_config('request.jwt.claim.sub', '33333333-3333-4333-8333-333333333333', false);
select set_config('realtime.topic', 'joyheart-typing:55555555-5555-4555-8555-555555555555', false);
set role authenticated;
do $$
begin
  insert into realtime.messages(topic, extension, payload, private)
  values ('joyheart-typing:55555555-5555-4555-8555-555555555555', 'presence', '{"typing":true}'::jsonb, true);
  raise exception 'outsider typing was allowed';
exception
  when insufficient_privilege then null;
end
$$;

do $$
declare v_visible integer;
begin
  select count(*) into v_visible from realtime.messages;
  if v_visible <> 0 then raise exception 'outsider could read typing presence'; end if;
end
$$;

reset role;
do $$
declare v_messages integer;
begin
  select count(*) into v_messages from public.messages;
  if v_messages <> 1 then raise exception 'typing presence was stored as a message'; end if;
  if exists (select 1 from public.messages where body like '%typing%') then
    raise exception 'typing text was written into a message';
  end if;
end
$$;
