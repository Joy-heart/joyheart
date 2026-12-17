-- Isolated messaging security checks. Synthetic users only.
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

grant usage on schema auth to authenticated, anon;
grant execute on function auth.uid() to authenticated, anon;
revoke all on schema private from public, anon;
grant usage on schema private to authenticated;

create table if not exists public.profile_blocks (
  id uuid primary key default gen_random_uuid(),
  blocker_id uuid not null references auth.users(id) on delete cascade,
  blocked_id uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  constraint profile_blocks_pair_unique unique (blocker_id, blocked_id)
);

create table if not exists public.profile_matches (
  id uuid primary key default gen_random_uuid(),
  member_low uuid not null references auth.users(id) on delete cascade,
  member_high uuid not null references auth.users(id) on delete cascade,
  status text not null default 'active',
  created_at timestamptz not null default now(),
  ended_at timestamptz,
  constraint profile_matches_ordered_pair check (member_low < member_high)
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
  reply_to_message_id uuid references public.messages(id) on delete set null,
  edited_at timestamptz,
  deleted_at timestamptz
);

create table if not exists public.member_reports (
  id uuid primary key default gen_random_uuid(),
  reporter_id uuid not null references auth.users(id) on delete cascade,
  reported_id uuid not null references auth.users(id) on delete cascade,
  conversation_id uuid references public.conversations(id) on delete set null,
  message_id uuid references public.messages(id) on delete set null,
  reason text not null,
  status text not null default 'open',
  created_at timestamptz not null default now()
);

create table if not exists public.staff_roles (
  user_id uuid primary key references auth.users(id) on delete cascade,
  role text not null,
  is_active boolean not null default true,
  created_at timestamptz not null default now()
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

alter table public.profile_matches enable row level security;
alter table public.profile_blocks enable row level security;
alter table public.conversations enable row level security;
alter table public.messages enable row level security;

drop policy if exists "match participants read matches" on public.profile_matches;
create policy "match participants read matches"
on public.profile_matches for select to authenticated
using ((select auth.uid()) in (member_low, member_high));

drop policy if exists "members read own blocks" on public.profile_blocks;
create policy "members read own blocks"
on public.profile_blocks for select to authenticated
using (blocker_id = (select auth.uid()));

drop policy if exists "conversation participants read conversations" on public.conversations;
create policy "conversation participants read conversations"
on public.conversations for select to authenticated
using (exists (
  select 1 from public.profile_matches m
  where m.id = conversations.match_id
    and m.status = 'active'
    and (select auth.uid()) in (m.member_low, m.member_high)
));

drop policy if exists "conversation participants read messages" on public.messages;
create policy "conversation participants read messages"
  on public.messages for select to authenticated
  using (exists (
    select 1
    from public.conversations c
    join public.profile_matches m on m.id = c.match_id
    where c.id = messages.conversation_id
      and m.status = 'active'
      and (select auth.uid()) in (m.member_low, m.member_high)
      and not exists (
        select 1 from public.profile_blocks b
        where (b.blocker_id = (select auth.uid()) and b.blocked_id = case
          when m.member_low = (select auth.uid()) then m.member_high else m.member_low end)
           or (b.blocker_id = case
          when m.member_low = (select auth.uid()) then m.member_high else m.member_low end
          and b.blocked_id = (select auth.uid()))
      )
  ));

revoke all on public.profile_blocks, public.profile_matches, public.conversations, public.messages, public.member_reports from anon, authenticated;
grant select on public.profile_blocks, public.profile_matches, public.conversations, public.messages to authenticated;

create or replace function private.joyheart_account_can_hold_staff(p_user uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from auth.users account
    where account.id = p_user
      and account.email_confirmed_at is not null
      and account.deleted_at is null
      and (account.banned_until is null or account.banned_until <= pg_catalog.now())
  );
$$;
alter function private.joyheart_account_can_hold_staff(uuid) owner to postgres;
revoke all on function private.joyheart_account_can_hold_staff(uuid) from public, anon, authenticated;

create or replace function private.joyheart_is_active_staff()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.staff_roles assignment
    where assignment.user_id = auth.uid()
      and assignment.is_active is true
      and assignment.role in ('moderator', 'admin', 'super_admin')
      and private.joyheart_account_can_hold_staff(assignment.user_id)
  );
$$;
alter function private.joyheart_is_active_staff() owner to postgres;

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
alter function private.joyheart_current_staff_role() owner to postgres;

create or replace function private.joyheart_send_message(p_conversation_id uuid, p_body text, p_reply_to_message_id uuid default null)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := auth.uid();
  v_message_id uuid;
begin
  if v_actor is null then raise exception 'Authentication required'; end if;
  if p_body is null or char_length(btrim(p_body)) not between 1 and 4000 then
    raise exception 'Message must be between 1 and 4000 characters';
  end if;
  if not exists (
    select 1 from public.conversations c
    join public.profile_matches m on m.id = c.match_id
    where c.id = p_conversation_id and m.status = 'active'
      and v_actor in (m.member_low, m.member_high)
      and not exists (
        select 1 from public.profile_blocks b
        where (b.blocker_id = v_actor and b.blocked_id = case
          when m.member_low = v_actor then m.member_high else m.member_low end)
           or (b.blocker_id = case
          when m.member_low = v_actor then m.member_high else m.member_low end
          and b.blocked_id = v_actor)
      )
  ) then raise exception 'Conversation is unavailable'; end if;
  if p_reply_to_message_id is not null and not exists (
    select 1 from public.messages replied
    where replied.id = p_reply_to_message_id and replied.conversation_id = p_conversation_id
  ) then raise exception 'The replied-to message is unavailable'; end if;
  insert into public.messages(conversation_id, sender_id, body, reply_to_message_id)
  values (p_conversation_id, v_actor, btrim(p_body), p_reply_to_message_id)
  returning id into v_message_id;
  update public.conversations set last_message_at = now() where id = p_conversation_id;
  return v_message_id;
end;
$$;
alter function private.joyheart_send_message(uuid, text, uuid) owner to postgres;

create or replace function public.joyheart_send_message(p_conversation_id uuid, p_body text, p_reply_to_message_id uuid default null)
returns uuid language sql security invoker set search_path = ''
as $$ select private.joyheart_send_message(p_conversation_id, p_body, p_reply_to_message_id); $$;
revoke all on function public.joyheart_send_message(uuid, text, uuid) from public, anon;
grant execute on function public.joyheart_send_message(uuid, text, uuid) to authenticated;
grant execute on function private.joyheart_send_message(uuid, text, uuid) to authenticated;

create or replace function private.joyheart_delete_message(p_message_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare v_actor uuid := auth.uid(); v_conversation uuid;
begin
  if v_actor is null then raise exception 'Authentication required'; end if;
  select conversation_id into v_conversation from public.messages
  where id = p_message_id and sender_id = v_actor and deleted_at is null and created_at > now() - interval '24 hours'
  for update;
  if v_conversation is null then raise exception 'This message can no longer be deleted'; end if;
  update public.messages set body = '[This message was deleted]', deleted_at = pg_catalog.now() where id = p_message_id;
end; $$;
alter function private.joyheart_delete_message(uuid) owner to postgres;
create or replace function public.joyheart_delete_message(p_message_id uuid)
returns void language sql security invoker set search_path = '' as $$ select private.joyheart_delete_message(p_message_id); $$;
revoke all on function public.joyheart_delete_message(uuid) from public, anon;
grant execute on function public.joyheart_delete_message(uuid) to authenticated;
grant execute on function private.joyheart_delete_message(uuid) to authenticated;

create or replace function private.joyheart_block_member(p_target_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare v_actor uuid := auth.uid();
begin
  if v_actor is null then raise exception 'Authentication required'; end if;
  if p_target_id is null or p_target_id = v_actor then raise exception 'Invalid target'; end if;
  insert into public.profile_blocks(blocker_id, blocked_id) values (v_actor, p_target_id) on conflict (blocker_id, blocked_id) do nothing;
  update public.profile_matches
  set status = 'blocked', ended_at = now()
  where member_low = least(v_actor, p_target_id) and member_high = greatest(v_actor, p_target_id) and status = 'active';
end; $$;
alter function private.joyheart_block_member(uuid) owner to postgres;
create or replace function public.joyheart_block_member(p_target_id uuid)
returns void language sql security invoker set search_path = '' as $$ select private.joyheart_block_member(p_target_id); $$;
revoke all on function public.joyheart_block_member(uuid) from public, anon;
grant execute on function public.joyheart_block_member(uuid) to authenticated;
grant execute on function private.joyheart_block_member(uuid) to authenticated;

create or replace function private.joyheart_unmatch_member(p_match_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare v_actor uuid := auth.uid(); v_updated integer;
begin
  if v_actor is null then raise exception 'Authentication required'; end if;
  update public.profile_matches
  set status = 'unmatched', ended_at = now()
  where id = p_match_id and status = 'active' and v_actor in (member_low, member_high);
  get diagnostics v_updated = row_count;
  if v_updated = 0 then raise exception 'This match is unavailable or has already ended'; end if;
end; $$;
alter function private.joyheart_unmatch_member(uuid) owner to postgres;
create or replace function public.joyheart_unmatch_member(p_match_id uuid)
returns void language sql security invoker set search_path = '' as $$ select private.joyheart_unmatch_member(p_match_id); $$;
revoke all on function public.joyheart_unmatch_member(uuid) from public, anon;
grant execute on function public.joyheart_unmatch_member(uuid) to authenticated;
grant execute on function private.joyheart_unmatch_member(uuid) to authenticated;

create or replace function private.joyheart_mark_conversation_read(p_conversation_id uuid)
returns integer language plpgsql security definer set search_path = '' as $$
declare v_actor uuid := auth.uid(); v_updated integer;
begin
  if v_actor is null then raise exception 'Authentication required'; end if;
  if not exists (
    select 1 from public.conversations c
    join public.profile_matches m on m.id = c.match_id
    where c.id = p_conversation_id and m.status = 'active' and v_actor in (m.member_low, m.member_high)
  ) then raise exception 'Conversation is unavailable'; end if;
  update public.messages set read_at = now()
  where conversation_id = p_conversation_id and sender_id <> v_actor and read_at is null;
  get diagnostics v_updated = row_count;
  return v_updated;
end; $$;
alter function private.joyheart_mark_conversation_read(uuid) owner to postgres;
create or replace function public.joyheart_mark_conversation_read(p_conversation_id uuid)
returns integer language sql security invoker set search_path = '' as $$ select private.joyheart_mark_conversation_read(p_conversation_id); $$;
revoke all on function public.joyheart_mark_conversation_read(uuid) from public, anon;
grant execute on function public.joyheart_mark_conversation_read(uuid) to authenticated;
grant execute on function private.joyheart_mark_conversation_read(uuid) to authenticated;

\ir ../migrations/20261217190000_joyheart_message_revisions_and_report_review.sql

create or replace function public.joyheart_edit_message(p_message_id uuid, p_body text)
returns void language sql security invoker set search_path = '' as $$ select private.joyheart_edit_message(p_message_id, p_body); $$;
revoke all on function public.joyheart_edit_message(uuid, text) from public, anon;
grant execute on function public.joyheart_edit_message(uuid, text) to authenticated;

insert into auth.users (id, email, email_confirmed_at) values
  ('11111111-1111-4111-8111-111111111111', 'member.a@example.com', now()),
  ('22222222-2222-4222-8222-222222222222', 'member.b@example.com', now()),
  ('33333333-3333-4333-8333-333333333333', 'member.c@example.com', now()),
  ('44444444-4444-4444-8444-444444444444', 'member.d@example.com', now()),
  ('55555555-5555-4555-8555-555555555555', 'member.e@example.com', now()),
  ('66666666-6666-4666-8666-666666666666', 'member.f@example.com', now()),
  ('77777777-7777-4777-8777-777777777777', 'moderator@example.com', now()),
  ('88888888-8888-4888-8888-888888888888', 'admin@example.com', now()),
  ('99999999-9999-4999-8999-999999999999', 'super@example.com', now()),
  ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'inactive@example.com', now()),
  ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 'unverified@example.com', null)
on conflict (id) do nothing;

insert into public.staff_roles (user_id, role, is_active) values
  ('77777777-7777-4777-8777-777777777777', 'moderator', true),
  ('88888888-8888-4888-8888-888888888888', 'admin', true),
  ('99999999-9999-4999-8999-999999999999', 'super_admin', true),
  ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'moderator', false)
on conflict (user_id) do nothing;

insert into public.profile_matches (id, member_low, member_high, status) values
  ('10000000-0000-4000-8000-000000000001', '11111111-1111-4111-8111-111111111111', '22222222-2222-4222-8222-222222222222', 'active'),
  ('10000000-0000-4000-8000-000000000002', '11111111-1111-4111-8111-111111111111', '33333333-3333-4333-8333-333333333333', 'active'),
  ('10000000-0000-4000-8000-000000000003', '11111111-1111-4111-8111-111111111111', '44444444-4444-4444-8444-444444444444', 'active'),
  ('10000000-0000-4000-8000-000000000004', '55555555-5555-4555-8555-555555555555', '66666666-6666-4666-8666-666666666666', 'active')
on conflict (id) do nothing;

insert into public.conversations (id, match_id) values
  ('20000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000001'),
  ('20000000-0000-4000-8000-000000000002', '10000000-0000-4000-8000-000000000002'),
  ('20000000-0000-4000-8000-000000000003', '10000000-0000-4000-8000-000000000003'),
  ('20000000-0000-4000-8000-000000000004', '10000000-0000-4000-8000-000000000004')
on conflict (id) do nothing;

insert into public.messages (id, conversation_id, sender_id, body, created_at) values
  ('30000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000001', '11111111-1111-4111-8111-111111111111', 'Hello from A', now()),
  ('30000000-0000-4000-8000-000000000002', '20000000-0000-4000-8000-000000000001', '22222222-2222-4222-8222-222222222222', 'Hello from B', now()),
  ('30000000-0000-4000-8000-000000000003', '20000000-0000-4000-8000-000000000001', '11111111-1111-4111-8111-111111111111', 'Too old to edit', now() - interval '16 minutes'),
  ('30000000-0000-4000-8000-000000000004', '20000000-0000-4000-8000-000000000004', '55555555-5555-4555-8555-555555555555', 'Private to E and F', now())
on conflict (id) do nothing;

insert into private.joyheart_message_evidence (message_id, conversation_id, sender_id, original_body, original_created_at, deleted_at)
values ('30000000-0000-4000-8000-000000000002', '20000000-0000-4000-8000-000000000001', '22222222-2222-4222-8222-222222222222', 'Original from B', now() - interval '1 minute', now())
on conflict (message_id) do nothing;

insert into public.member_reports (id, reporter_id, reported_id, conversation_id, message_id, reason)
values ('40000000-0000-4000-8000-000000000001', '11111111-1111-4111-8111-111111111111', '22222222-2222-4222-8222-222222222222', '20000000-0000-4000-8000-000000000001', '30000000-0000-4000-8000-000000000002', 'A private safety concern')
on conflict (id) do nothing;

select set_config('request.jwt.claim.sub', '11111111-1111-4111-8111-111111111111', false);
set role authenticated;

do $$
begin
  if (select count(*) from public.messages where conversation_id = '20000000-0000-4000-8000-000000000004') <> 0 then
    raise exception 'Member A read an unrelated conversation';
  end if;
  if (select count(*) from public.messages where id = '30000000-0000-4000-8000-000000000001') <> 1 then
    raise exception 'Member A could not read their own conversation';
  end if;
  begin
    perform public.joyheart_edit_message('30000000-0000-4000-8000-000000000002', 'A rewrote B');
    raise exception 'Member A edited Member B message';
  exception when insufficient_privilege then
    if sqlerrm not like '%This message can no longer be edited%' then raise; end if;
  end;
  begin
    perform public.joyheart_delete_message('30000000-0000-4000-8000-000000000002');
    raise exception 'Member A deleted Member B message';
  exception when others then
    if sqlerrm not like '%This message can no longer be deleted%' then raise; end if;
  end;
  begin
    perform public.joyheart_edit_message('30000000-0000-4000-8000-000000000003', 'Edited too late');
    raise exception 'Expired edit was accepted';
  exception when insufficient_privilege then
    if sqlerrm not like '%This message can no longer be edited%' then raise; end if;
  end;
  perform public.joyheart_edit_message('30000000-0000-4000-8000-000000000001', 'Hello from A, revised');
  if public.joyheart_mark_conversation_read('20000000-0000-4000-8000-000000000001') < 1 then
    raise exception 'Seen status did not mark the other member message';
  end if;
  perform public.joyheart_send_message('20000000-0000-4000-8000-000000000001', 'Replying to B', '30000000-0000-4000-8000-000000000002');
  perform public.joyheart_send_message('20000000-0000-4000-8000-000000000002', 'A message before the block', null);
end
$$;

reset role;

do $$
begin
  if (select body from public.messages where id = '30000000-0000-4000-8000-000000000001') <> 'Hello from A, revised' then
    raise exception 'Edit did not save the new message';
  end if;
  if (select previous_body from private.joyheart_message_revisions where message_id = '30000000-0000-4000-8000-000000000001') <> 'Hello from A' then
    raise exception 'Previous message text was not preserved';
  end if;
  if (select read_at from public.messages where id = '30000000-0000-4000-8000-000000000001') is not null then
    raise exception 'Seen status marked the caller''s own message';
  end if;
  if (select read_at from public.messages where id = '30000000-0000-4000-8000-000000000002') is null then
    raise exception 'Seen status missed the other member message';
  end if;
  begin
    update private.joyheart_message_revisions set previous_body = 'tampered';
    raise exception 'Revision record was updated';
  exception when insufficient_privilege then
    if sqlerrm not like '%JOYHEART_MESSAGE_REVISION_IMMUTABLE%' then raise; end if;
  end;
  begin
    delete from private.joyheart_message_revisions;
    raise exception 'Revision record was deleted';
  exception when insufficient_privilege then
    if sqlerrm not like '%JOYHEART_MESSAGE_REVISION_IMMUTABLE%' then raise; end if;
  end;
end
$$;

set role authenticated;
do $$
begin
  begin
    perform count(*) from private.joyheart_message_revisions;
    raise exception 'Member read revision history';
  exception when insufficient_privilege then
    null;
  end;
end
$$;
reset role;

select set_config('request.jwt.claim.sub', '33333333-3333-4333-8333-333333333333', false);
set role authenticated;
do $$ begin perform public.joyheart_block_member('11111111-1111-4111-8111-111111111111'); end $$;
select set_config('request.jwt.claim.sub', '11111111-1111-4111-8111-111111111111', false);
do $$
begin
  begin
    perform public.joyheart_send_message('20000000-0000-4000-8000-000000000002', 'This should be blocked', null);
    raise exception 'Blocked member sent a message';
  exception when others then
    if sqlerrm not like '%Conversation is unavailable%' then raise; end if;
  end;
  perform public.joyheart_unmatch_member('10000000-0000-4000-8000-000000000003');
  begin
    perform public.joyheart_send_message('20000000-0000-4000-8000-000000000003', 'This match has ended', null);
    raise exception 'Unmatched member continued messaging';
  exception when others then
    if sqlerrm not like '%Conversation is unavailable%' then raise; end if;
  end;
  begin
    perform * from public.joyheart_list_member_reports();
    raise exception 'Member listed staff reports';
  exception when insufficient_privilege then
    if sqlerrm not like '%JOYHEART_STAFF_REQUIRED%' then raise; end if;
  end;
end
$$;
reset role;

set role anon;
do $$
begin
  begin
    perform public.joyheart_send_message('20000000-0000-4000-8000-000000000001', 'Anonymous', null);
    raise exception 'Anonymous user sent a message';
  exception when insufficient_privilege then
    null;
  end;
  begin
    perform * from public.joyheart_list_member_reports();
    raise exception 'Anonymous user listed reports';
  exception when insufficient_privilege then
    null;
  end;
end
$$;
reset role;

select set_config('request.jwt.claim.sub', '77777777-7777-4777-8777-777777777777', false);
set role authenticated;
do $$
declare
  v_open jsonb;
begin
  if (select count(*) from public.joyheart_list_member_reports()) <> 1 then
    raise exception 'Moderator could not review the report list';
  end if;
  v_open := public.joyheart_open_member_report('40000000-0000-4000-8000-000000000001');
  if v_open->'report'->>'reason' <> 'A private safety concern' then
    raise exception 'Moderator could not open the reported conversation context';
  end if;
  if jsonb_array_length(v_open->'messages') < 1 then
    raise exception 'Moderator did not receive the reported conversation';
  end if;
  begin
    perform * from public.joyheart_report_message_revisions('40000000-0000-4000-8000-000000000001');
    raise exception 'Moderator read edit history';
  exception when insufficient_privilege then
    if sqlerrm not like '%JOYHEART_STAFF_EVIDENCE_FORBIDDEN%' then raise; end if;
  end;
  begin
    perform * from public.joyheart_report_deleted_evidence('40000000-0000-4000-8000-000000000001');
    raise exception 'Moderator read deleted-message evidence';
  exception when insufficient_privilege then
    if sqlerrm not like '%JOYHEART_DELETED_EVIDENCE_FORBIDDEN%' then raise; end if;
  end;
end
$$;
reset role;

select set_config('request.jwt.claim.sub', '88888888-8888-4888-8888-888888888888', false);
set role authenticated;
do $$
begin
  if (select previous_body from public.joyheart_report_message_revisions('40000000-0000-4000-8000-000000000001')) <> 'Hello from A' then
    raise exception 'Admin could not read the preserved edit';
  end if;
  begin
    perform * from public.joyheart_report_deleted_evidence('40000000-0000-4000-8000-000000000001');
    raise exception 'Admin read protected deleted-message evidence';
  exception when insufficient_privilege then
    if sqlerrm not like '%JOYHEART_DELETED_EVIDENCE_FORBIDDEN%' then raise; end if;
  end;
end
$$;
reset role;

select set_config('request.jwt.claim.sub', '99999999-9999-4999-8999-999999999999', false);
set role authenticated;
do $$
begin
  if (select original_body from public.joyheart_report_deleted_evidence('40000000-0000-4000-8000-000000000001')) <> 'Original from B' then
    raise exception 'Super Admin could not read protected deleted-message evidence';
  end if;
end
$$;
reset role;

select set_config('request.jwt.claim.sub', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', false);
set role authenticated;
do $$
begin
  begin
    perform * from public.joyheart_list_member_reports();
    raise exception 'Inactive staff listed reports';
  exception when insufficient_privilege then
    if sqlerrm not like '%JOYHEART_STAFF_REQUIRED%' then raise; end if;
  end;
end
$$;
select set_config('request.jwt.claim.sub', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', false);
do $$
begin
  begin
    perform public.joyheart_open_member_report('40000000-0000-4000-8000-000000000001');
    raise exception 'Unverified staff opened a report';
  exception when insufficient_privilege then
    if sqlerrm not like '%JOYHEART_STAFF_REQUIRED%' then raise; end if;
  end;
end
$$;
reset role;

do $$
begin
  if (select count(*) from private.joyheart_report_review_audit where action = 'open_report') < 1 then
    raise exception 'Opening a report was not audited';
  end if;
  if exists (select 1 from private.joyheart_report_review_audit where action = 'view_deleted_evidence' and actor_id <> '99999999-9999-4999-8999-999999999999') then
    raise exception 'Deleted evidence was audited for a role other than Super Admin';
  end if;
  if coalesce((select proconfig::text from pg_proc where oid = 'private.joyheart_edit_message(uuid,text)'::regprocedure), '') !~ 'search_path=("")?' then
    raise exception 'Edit function does not use an empty search path';
  end if;
  if (select prosecdef from pg_proc where oid = 'public.joyheart_list_member_reports(timestamptz,uuid,integer)'::regprocedure) is not true then
    raise exception 'Public report list is not security definer';
  end if;
  if has_function_privilege('authenticated', 'private.joyheart_list_member_reports(timestamptz,uuid,integer)', 'EXECUTE') then
    raise exception 'Authenticated role can execute the private report list directly';
  end if;
  if has_table_privilege('authenticated', 'private.joyheart_message_revisions', 'SELECT') then
    raise exception 'Authenticated role has a table privilege on revisions';
  end if;
end
$$;
