-- Synthetic schema for conversation-image tests. Not production.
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
  if not exists (select 1 from pg_catalog.pg_roles where rolname = 'service_role') then
    create role service_role nologin;
  end if;
end
$$;

revoke all on schema private from public, anon;
grant usage on schema private to authenticated;

create table if not exists auth.users (
  id uuid primary key,
  email text,
  email_confirmed_at timestamptz,
  deleted_at timestamptz,
  banned_until timestamptz
);

create or replace function auth.uid()
returns uuid language sql stable as $$
  select nullif(pg_catalog.current_setting('request.jwt.claim.sub', true), '')::uuid
$$;

grant usage on schema auth, public to authenticated, anon, service_role;
grant execute on function auth.uid() to authenticated, anon, service_role;

create table if not exists public.profile_blocks (
  id uuid primary key default pg_catalog.gen_random_uuid(),
  blocker_id uuid not null references auth.users(id) on delete cascade,
  blocked_id uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default pg_catalog.now(),
  unique (blocker_id, blocked_id)
);

create table if not exists public.profile_matches (
  id uuid primary key,
  member_low uuid not null references auth.users(id) on delete cascade,
  member_high uuid not null references auth.users(id) on delete cascade,
  status text not null default 'active',
  created_at timestamptz not null default pg_catalog.now(),
  ended_at timestamptz,
  check (member_low < member_high)
);

create table if not exists public.conversations (
  id uuid primary key,
  match_id uuid not null unique references public.profile_matches(id) on delete cascade,
  created_at timestamptz not null default pg_catalog.now(),
  last_message_at timestamptz
);

create table if not exists public.messages (
  id uuid primary key default pg_catalog.gen_random_uuid(),
  conversation_id uuid not null references public.conversations(id) on delete cascade,
  sender_id uuid not null references auth.users(id) on delete cascade,
  body text not null check (char_length(btrim(body)) between 1 and 4000),
  created_at timestamptz not null default pg_catalog.now(),
  read_at timestamptz,
  reply_to_message_id uuid references public.messages(id) on delete set null,
  edited_at timestamptz,
  deleted_at timestamptz
);

create table if not exists public.member_reports (
  id uuid primary key default pg_catalog.gen_random_uuid(),
  reporter_id uuid not null references auth.users(id) on delete cascade,
  reported_id uuid not null references auth.users(id) on delete cascade,
  conversation_id uuid references public.conversations(id) on delete set null,
  message_id uuid references public.messages(id) on delete set null,
  reason text not null check (char_length(btrim(reason)) between 3 and 1000),
  status text not null default 'open',
  created_at timestamptz not null default pg_catalog.now(),
  check (reporter_id <> reported_id)
);

create table if not exists private.joyheart_message_evidence (
  message_id uuid primary key,
  conversation_id uuid not null,
  sender_id uuid not null,
  original_body text not null,
  original_created_at timestamptz not null,
  captured_at timestamptz not null default pg_catalog.now(),
  deleted_at timestamptz not null
);
revoke all on table private.joyheart_message_evidence from public, anon, authenticated;

create table if not exists private.joyheart_message_revisions (
  id bigint generated always as identity primary key,
  message_id uuid not null,
  conversation_id uuid not null,
  editor_id uuid not null,
  previous_body text not null,
  revised_at timestamptz not null default pg_catalog.now()
);
revoke all on table private.joyheart_message_revisions from public, anon, authenticated;

create table if not exists public.staff_roles (
  user_id uuid primary key references auth.users(id) on delete cascade,
  role text not null check (role in ('moderator', 'admin', 'super_admin')),
  is_active boolean not null default true
);

create or replace function private.joyheart_account_can_hold_staff(p_user uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from auth.users account
    where account.id = p_user
      and account.email_confirmed_at is not null
      and account.deleted_at is null
      and (account.banned_until is null or account.banned_until <= pg_catalog.now())
  );
$$;

insert into auth.users (id, email_confirmed_at) values
  ('11111111-1111-4111-8111-111111111111', pg_catalog.now()),
  ('22222222-2222-4222-8222-222222222222', pg_catalog.now()),
  ('33333333-3333-4333-8333-333333333333', pg_catalog.now()),
  ('44444444-4444-4444-8444-444444444401', pg_catalog.now()),
  ('44444444-4444-4444-8444-444444444402', pg_catalog.now()),
  ('44444444-4444-4444-8444-444444444403', pg_catalog.now())
on conflict do nothing;

insert into public.staff_roles (user_id, role, is_active) values
  ('44444444-4444-4444-8444-444444444401', 'moderator', true),
  ('44444444-4444-4444-8444-444444444402', 'admin', true),
  ('44444444-4444-4444-8444-444444444403', 'super_admin', true)
on conflict do nothing;

insert into public.profile_matches (id, member_low, member_high, status)
values ('55555555-5555-4555-8555-555555555551', '11111111-1111-4111-8111-111111111111', '22222222-2222-4222-8222-222222222222', 'active')
on conflict do nothing;

insert into public.conversations (id, match_id)
values ('55555555-5555-4555-8555-555555555552', '55555555-5555-4555-8555-555555555551')
on conflict do nothing;

insert into public.messages (id, conversation_id, sender_id, body)
values ('55555555-5555-4555-8555-555555555553', '55555555-5555-4555-8555-555555555552', '11111111-1111-4111-8111-111111111111', 'hello')
on conflict do nothing;

create or replace function private.joyheart_send_message(p_conversation_id uuid, p_body text, p_reply_to_message_id uuid default null)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_actor uuid := auth.uid(); v_id uuid;
begin
  if v_actor is null then raise exception 'Authentication required' using errcode = '42501'; end if;
  if p_body is null or pg_catalog.char_length(pg_catalog.btrim(p_body)) not between 1 and 4000 then
    raise exception 'Message must be between 1 and 4000 characters' using errcode = '22023';
  end if;
  insert into public.messages (conversation_id, sender_id, body, reply_to_message_id)
  values (p_conversation_id, v_actor, pg_catalog.btrim(p_body), p_reply_to_message_id)
  returning id into v_id;
  return v_id;
end; $$;

create or replace function public.joyheart_send_message(p_conversation_id uuid, p_body text, p_reply_to_message_id uuid default null)
returns uuid language sql security invoker set search_path = '' as $$
  select private.joyheart_send_message(p_conversation_id, p_body, p_reply_to_message_id);
$$;

create or replace function private.joyheart_block_member(p_target_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare v_actor uuid := auth.uid(); v_low uuid; v_high uuid;
begin
  if v_actor is null then raise exception 'Authentication required' using errcode = '42501'; end if;
  v_low := least(v_actor, p_target_id);
  v_high := greatest(v_actor, p_target_id);
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(v_low::text || ':' || v_high::text, 481516));
  insert into public.profile_blocks (blocker_id, blocked_id) values (v_actor, p_target_id) on conflict do nothing;
  update public.profile_matches
  set status = 'blocked', ended_at = pg_catalog.now()
  where member_low = v_low and member_high = v_high and status = 'active';
end; $$;

create or replace function public.joyheart_block_member(p_target_id uuid)
returns void language sql security invoker set search_path = '' as $$ select private.joyheart_block_member(p_target_id); $$;

create or replace function private.joyheart_unmatch_member(p_match_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare v_actor uuid := auth.uid(); v_updated integer;
begin
  if v_actor is null then raise exception 'Authentication required' using errcode = '42501'; end if;
  update public.profile_matches
  set status = 'unmatched', ended_at = pg_catalog.now()
  where id = p_match_id and status = 'active' and v_actor in (member_low, member_high);
  get diagnostics v_updated = row_count;
  if v_updated = 0 then raise exception 'This match is unavailable or has already ended' using errcode = '42501'; end if;
end; $$;

create or replace function public.joyheart_unmatch_member(p_match_id uuid)
returns void language sql security invoker set search_path = '' as $$ select private.joyheart_unmatch_member(p_match_id); $$;

create or replace function private.joyheart_edit_message(p_message_id uuid, p_body text)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_actor uuid := auth.uid();
  v_conversation uuid;
  v_previous text;
  v_low uuid;
  v_high uuid;
  v_status text;
begin
  if v_actor is null then raise exception 'Authentication required' using errcode = '42501'; end if;
  if p_body is null or pg_catalog.char_length(pg_catalog.btrim(p_body)) not between 1 and 4000 then
    raise exception 'Message must be between 1 and 4000 characters' using errcode = '22023';
  end if;
  select message.conversation_id, message.body into v_conversation, v_previous
  from public.messages message
  where message.id = p_message_id and message.sender_id = v_actor and message.deleted_at is null
  for update;
  if v_conversation is null then raise exception 'This message can no longer be edited' using errcode = '42501'; end if;
  select m.member_low, m.member_high into v_low, v_high
  from public.conversations c join public.profile_matches m on m.id = c.match_id
  where c.id = v_conversation;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(v_low::text || ':' || v_high::text, 481516));
  select m.status into v_status
  from public.conversations c join public.profile_matches m on m.id = c.match_id
  where c.id = v_conversation
  for update of m;
  if v_status is distinct from 'active' then raise exception 'Conversation is unavailable' using errcode = '42501'; end if;
  insert into private.joyheart_message_revisions (message_id, conversation_id, editor_id, previous_body)
  values (p_message_id, v_conversation, v_actor, v_previous);
  update public.messages set body = pg_catalog.btrim(p_body), edited_at = pg_catalog.now() where id = p_message_id;
end; $$;

create or replace function public.joyheart_edit_message(p_message_id uuid, p_body text)
returns void language sql security invoker set search_path = '' as $$ select private.joyheart_edit_message(p_message_id, p_body); $$;

do $$
begin
  if not exists (select 1 from pg_catalog.pg_publication where pubname = 'supabase_realtime') then
    create publication supabase_realtime;
  end if;
end
$$;

grant execute on function private.joyheart_send_message(uuid, text, uuid), private.joyheart_block_member(uuid), private.joyheart_unmatch_member(uuid), private.joyheart_edit_message(uuid, text) to authenticated;
grant execute on function public.joyheart_send_message(uuid, text, uuid), public.joyheart_block_member(uuid), public.joyheart_unmatch_member(uuid), public.joyheart_edit_message(uuid, text) to authenticated;
revoke all on table public.messages from authenticated;
