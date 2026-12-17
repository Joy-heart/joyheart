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
\ir ../migrations/20261217201000_joyheart_secure_message_edit.sql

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

insert into private.joyheart_message_revisions (message_id, conversation_id, editor_id, previous_body)
values ('30000000-0000-4000-8000-000000000004', '20000000-0000-4000-8000-000000000004', '55555555-5555-4555-8555-555555555555', 'Hidden from this report');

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
  if has_function_privilege('authenticated', 'private.joyheart_edit_message(uuid,text)', 'EXECUTE')
     or has_function_privilege('anon', 'private.joyheart_edit_message(uuid,text)', 'EXECUTE') then
    raise exception 'Clients can execute the private edit function directly';
  end if;
  if (select prosecdef from pg_proc where oid = 'public.joyheart_edit_message(uuid,text)'::regprocedure) is not true then
    raise exception 'Public edit wrapper is not security definer';
  end if;
  if has_table_privilege('authenticated', 'private.joyheart_message_revisions', 'SELECT') then
    raise exception 'Authenticated role has a table privilege on revisions';
  end if;
end
$$;

insert into auth.users (id, email, email_confirmed_at, banned_until) values
  ('12121212-1212-4212-8212-121212121212', 'member.g@example.com', now(), null),
  ('13131313-1313-4313-8313-131313131313', 'member.h@example.com', now(), null),
  ('cccccccc-cccc-4ccc-8ccc-cccccccccccc', 'banned.staff@example.com', now(), now() + interval '1 day'),
  ('dddddddd-dddd-4ddd-8ddd-dddddddddddd', 'removed.staff@example.com', now(), null)
on conflict (id) do nothing;

insert into public.staff_roles (user_id, role, is_active)
values ('cccccccc-cccc-4ccc-8ccc-cccccccccccc', 'admin', true)
on conflict (user_id) do nothing;

insert into public.profile_matches (id, member_low, member_high, status)
values ('10000000-0000-4000-8000-000000000005', '12121212-1212-4212-8212-121212121212', '13131313-1313-4313-8313-131313131313', 'active')
on conflict (id) do nothing;

insert into public.conversations (id, match_id)
values ('20000000-0000-4000-8000-000000000005', '10000000-0000-4000-8000-000000000005')
on conflict (id) do nothing;

insert into public.messages (id, conversation_id, sender_id, body, created_at) values
  ('30000000-0000-4000-8000-000000000010', '20000000-0000-4000-8000-000000000005', '12121212-1212-4212-8212-121212121212', 'First text', now()),
  ('30000000-0000-4000-8000-000000000013', '20000000-0000-4000-8000-000000000005', '13131313-1313-4313-8313-131313131313', 'H original', now()),
  ('30000000-0000-4000-8000-000000000014', '20000000-0000-4000-8000-000000000005', '12121212-1212-4212-8212-121212121212', 'Delete me', now()),
  ('30000000-0000-4000-8000-000000000012', '20000000-0000-4000-8000-000000000005', '12121212-1212-4212-8212-121212121212', 'Locked text', now())
on conflict (id) do nothing;

select set_config('request.jwt.claim.sub', '12121212-1212-4212-8212-121212121212', false);
set role authenticated;
do $$
begin
  perform public.joyheart_edit_message('30000000-0000-4000-8000-000000000010', 'Second text');
  perform public.joyheart_edit_message('30000000-0000-4000-8000-000000000010', 'Third text');
  begin
    perform public.joyheart_edit_message('30000000-0000-4000-8000-000000000010', '   ');
    raise exception 'A blank edit was accepted';
  exception when invalid_parameter_value then
    null;
  end;
  perform public.joyheart_delete_message('30000000-0000-4000-8000-000000000014');
  begin
    perform public.joyheart_edit_message('30000000-0000-4000-8000-000000000014', 'Edited after delete');
    raise exception 'A deleted message was edited';
  exception when insufficient_privilege then
    if sqlerrm not like '%This message can no longer be edited%' then raise; end if;
  end;
end
$$;
reset role;

do $$
begin
  if (select body from public.messages where id = '30000000-0000-4000-8000-000000000010') <> 'Third text' then
    raise exception 'Serial edits did not save the latest body';
  end if;
  if (select count(*) from private.joyheart_message_revisions where message_id = '30000000-0000-4000-8000-000000000010') <> 2 then
    raise exception 'Serial edits did not preserve every previous body';
  end if;
  if exists (
    select 1 from private.joyheart_message_revisions
    where message_id = '30000000-0000-4000-8000-000000000010'
      and previous_body not in ('First text', 'Second text')
  ) then
    raise exception 'Revision history does not match the edited message';
  end if;
  if exists (select 1 from private.joyheart_message_revisions where message_id = '30000000-0000-4000-8000-000000000014') then
    raise exception 'Editing a deleted message created a revision';
  end if;
end
$$;

select set_config('request.jwt.claim.sub', '13131313-1313-4313-8313-131313131313', false);
set role authenticated;
do $$
begin
  begin
    perform public.joyheart_edit_message('30000000-0000-4000-8000-000000000010', 'H rewrote G');
    raise exception 'The other member edited the message';
  exception when insufficient_privilege then
    if sqlerrm not like '%This message can no longer be edited%' then raise; end if;
  end;
end
$$;
reset role;

do $$
begin
  if (select count(*) from private.joyheart_message_revisions where message_id = '30000000-0000-4000-8000-000000000010') <> 2 then
    raise exception 'A rejected cross-member edit created a revision';
  end if;
end
$$;

insert into public.profile_blocks (blocker_id, blocked_id)
values ('12121212-1212-4212-8212-121212121212', '13131313-1313-4313-8313-131313131313');

select set_config('request.jwt.claim.sub', '12121212-1212-4212-8212-121212121212', false);
set role authenticated;
do $$
begin
  begin
    perform public.joyheart_edit_message('30000000-0000-4000-8000-000000000012', 'Edited while blocking');
    raise exception 'A blocker edited while the match was still active';
  exception when insufficient_privilege then
    if sqlerrm not like '%Conversation is unavailable%' then raise; end if;
  end;
end
$$;
select set_config('request.jwt.claim.sub', '13131313-1313-4313-8313-131313131313', false);
do $$
begin
  begin
    perform public.joyheart_edit_message('30000000-0000-4000-8000-000000000013', 'Edited after being blocked');
    raise exception 'A blocked member edited while the match was still active';
  exception when insufficient_privilege then
    if sqlerrm not like '%Conversation is unavailable%' then raise; end if;
  end;
end
$$;
reset role;

delete from public.profile_blocks
where blocker_id = '12121212-1212-4212-8212-121212121212'
  and blocked_id = '13131313-1313-4313-8313-131313131313';
insert into public.profile_blocks (blocker_id, blocked_id)
values ('13131313-1313-4313-8313-131313131313', '12121212-1212-4212-8212-121212121212');

select set_config('request.jwt.claim.sub', '12121212-1212-4212-8212-121212121212', false);
set role authenticated;
do $$
begin
  begin
    perform public.joyheart_edit_message('30000000-0000-4000-8000-000000000012', 'Edited after the other block');
    raise exception 'The sender edited after the other participant blocked them';
  exception when insufficient_privilege then
    if sqlerrm not like '%Conversation is unavailable%' then raise; end if;
  end;
end
$$;
reset role;

do $$
begin
  if exists (select 1 from private.joyheart_message_revisions where message_id = '30000000-0000-4000-8000-000000000012') then
    raise exception 'A blocked edit created a revision';
  end if;
  if (select body from public.messages where id = '30000000-0000-4000-8000-000000000012') <> 'Locked text' then
    raise exception 'A blocked edit changed the message';
  end if;
end
$$;

delete from public.profile_blocks
where blocker_id = '13131313-1313-4313-8313-131313131313'
  and blocked_id = '12121212-1212-4212-8212-121212121212';
update public.profile_matches
set status = 'unmatched', ended_at = now()
where id = '10000000-0000-4000-8000-000000000005';

select set_config('request.jwt.claim.sub', '12121212-1212-4212-8212-121212121212', false);
set role authenticated;
do $$
begin
  begin
    perform public.joyheart_edit_message('30000000-0000-4000-8000-000000000012', 'Edited after unmatch');
    raise exception 'An unmatched conversation was edited';
  exception when insufficient_privilege then
    if sqlerrm not like '%Conversation is unavailable%' then raise; end if;
  end;
end
$$;
reset role;

create extension if not exists dblink;
select dblink_connect(
  'edit_race',
  format('host=127.0.0.1 port=%s dbname=%s user=postgres', inet_server_port(), current_database())
);
select dblink_exec('edit_race', 'begin');
select *
from dblink(
  'edit_race',
  $lock$select id from public.messages where id = '30000000-0000-4000-8000-000000000012' for update$lock$
) as locked(id uuid);

update public.profile_matches
set status = 'active', ended_at = null
where id = '10000000-0000-4000-8000-000000000005';

select set_config('lock_timeout', '400ms', false);
select set_config('request.jwt.claim.sub', '12121212-1212-4212-8212-121212121212', false);
set role authenticated;
do $$
begin
  begin
    perform public.joyheart_edit_message('30000000-0000-4000-8000-000000000012', 'Concurrent edit');
    raise exception 'A concurrent edit bypassed the message lock';
  exception when lock_not_available then
    null;
  end;
end
$$;
reset role;
select set_config('lock_timeout', '0', false);
select dblink_exec('edit_race', 'rollback');
select dblink_disconnect('edit_race');

do $$
begin
  if exists (select 1 from private.joyheart_message_revisions where message_id = '30000000-0000-4000-8000-000000000012') then
    raise exception 'A locked concurrent edit created a revision';
  end if;
  if (select body from public.messages where id = '30000000-0000-4000-8000-000000000012') <> 'Locked text' then
    raise exception 'A locked concurrent edit changed the message';
  end if;
end
$$;

update public.messages
set deleted_at = pg_catalog.now(), body = 'SECRET_DELETED_BODY'
where id = '30000000-0000-4000-8000-000000000002';

select set_config('request.jwt.claim.sub', '77777777-7777-4777-8777-777777777777', false);
set role authenticated;
do $$
declare
  v_open jsonb;
begin
  v_open := public.joyheart_open_member_report('40000000-0000-4000-8000-000000000001');
  if v_open::text like '%SECRET_DELETED_BODY%' or v_open::text like '%Original from B%' then
    raise exception 'Report context exposed protected message text';
  end if;
  begin
    perform private.joyheart_edit_message('30000000-0000-4000-8000-000000000010', 'private call');
    raise exception 'A staff member called the private edit function';
  exception when insufficient_privilege then
    null;
  end;
  begin
    perform private.joyheart_report_message_revisions('40000000-0000-4000-8000-000000000001');
    raise exception 'A moderator called the private revision function';
  exception when insufficient_privilege then
    null;
  end;
  begin
    update private.joyheart_report_review_audit set action = 'open_report';
    raise exception 'Staff changed an audit record';
  exception when insufficient_privilege then
    null;
  end;
end
$$;
reset role;

select set_config('request.jwt.claim.sub', 'cccccccc-cccc-4ccc-8ccc-cccccccccccc', false);
set role authenticated;
do $$
begin
  begin
    perform * from public.joyheart_list_member_reports();
    raise exception 'Banned staff listed reports';
  exception when insufficient_privilege then
    if sqlerrm not like '%JOYHEART_STAFF_REQUIRED%' then raise; end if;
  end;
end
$$;
select set_config('request.jwt.claim.sub', 'dddddddd-dddd-4ddd-8ddd-dddddddddddd', false);
do $$
begin
  begin
    perform public.joyheart_open_member_report('40000000-0000-4000-8000-000000000001');
    raise exception 'Removed staff opened a report';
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
    perform private.joyheart_edit_message('30000000-0000-4000-8000-000000000010', 'anon private');
    raise exception 'Anonymous user called the private edit function';
  exception when insufficient_privilege then
    null;
  end;
  begin
    perform private.joyheart_list_member_reports(null, null, 50);
    raise exception 'Anonymous user called the private report list';
  exception when insufficient_privilege then
    null;
  end;
end
$$;
reset role;

do $$
begin
  begin
    update private.joyheart_report_review_audit set action = 'open_report';
    raise exception 'Audit record was updated';
  exception when insufficient_privilege then
    if sqlerrm not like '%JOYHEART_REPORT_AUDIT_IMMUTABLE%' then raise; end if;
  end;
  begin
    delete from private.joyheart_report_review_audit;
    raise exception 'Audit record was deleted';
  exception when insufficient_privilege then
    if sqlerrm not like '%JOYHEART_REPORT_AUDIT_IMMUTABLE%' then raise; end if;
  end;
end
$$;

-- Two-session block versus edit. A third session holds the match row so the
-- function that acquires the pair lock first is forced to wait before commit.
insert into auth.users (id, email, email_confirmed_at) values
  ('14141414-1414-4414-8414-141414141414', 'member.i@example.com', now()),
  ('15151515-1515-4515-8515-151515151515', 'member.j@example.com', now()),
  ('16161616-1616-4616-8616-161616161616', 'member.k@example.com', now()),
  ('17171717-1717-4717-8717-171717171717', 'member.l@example.com', now())
on conflict (id) do nothing;

insert into public.profile_matches (id, member_low, member_high, status) values
  ('10000000-0000-4000-8000-000000000006', '14141414-1414-4414-8414-141414141414', '15151515-1515-4515-8515-151515151515', 'active'),
  ('10000000-0000-4000-8000-000000000007', '16161616-1616-4616-8616-161616161616', '17171717-1717-4717-8717-171717171717', 'active')
on conflict (id) do nothing;

insert into public.conversations (id, match_id) values
  ('20000000-0000-4000-8000-000000000006', '10000000-0000-4000-8000-000000000006'),
  ('20000000-0000-4000-8000-000000000007', '10000000-0000-4000-8000-000000000007')
on conflict (id) do nothing;

insert into public.messages (id, conversation_id, sender_id, body, created_at) values
  ('30000000-0000-4000-8000-000000000020', '20000000-0000-4000-8000-000000000006', '14141414-1414-4414-8414-141414141414', 'Before block race', now()),
  ('30000000-0000-4000-8000-000000000021', '20000000-0000-4000-8000-000000000007', '16161616-1616-4616-8616-161616161616', 'Before edit waits', now())
on conflict (id) do nothing;

create extension if not exists dblink;

create temporary table joyheart_deadlock_snapshot as
select deadlocks as before_count
from pg_stat_database
where datname = current_database();

select dblink_connect('hold_edit_first', format('host=127.0.0.1 port=%s dbname=%s user=postgres', inet_server_port(), current_database()));
select dblink_connect('run_edit_first', format('host=127.0.0.1 port=%s dbname=%s user=postgres', inet_server_port(), current_database()));
select dblink_connect('run_block_second', format('host=127.0.0.1 port=%s dbname=%s user=postgres', inet_server_port(), current_database()));
select dblink_exec('hold_edit_first', 'begin');
select *
from dblink(
  'hold_edit_first',
  $hold$select id from public.profile_matches where id = '10000000-0000-4000-8000-000000000006' for update$hold$
) as held(id uuid);

select dblink_send_query(
  'run_edit_first',
  $edit$
    /* EDIT_PAIR_LOCK_FIRST */
    with auth as (
      select set_config('request.jwt.claim.sub', '14141414-1414-4414-8414-141414141414', false) as jwt
    )
    select public.joyheart_edit_message('30000000-0000-4000-8000-000000000020', 'Edited before the block')::text
    from auth
  $edit$
);

do $$
declare
  i integer := 0;
  v_ready boolean;
begin
  loop
    select exists (
      select 1
      from pg_stat_activity activity
      join pg_locks held on held.pid = activity.pid
      where activity.query like '%EDIT_PAIR_LOCK_FIRST%'
        and activity.state = 'active'
        and activity.pid <> pg_catalog.pg_backend_pid()
        and activity.wait_event_type = 'Lock'
        and held.locktype = 'advisory'
        and held.granted
        and held.mode = 'ExclusiveLock'
    ) into v_ready;
    exit when v_ready;
    i := i + 1;
    if i > 200 then
      raise exception 'Edit did not obtain the pair lock before the block';
    end if;
    perform pg_catalog.pg_sleep(0.05);
  end loop;
end
$$;

select dblink_send_query(
  'run_block_second',
  $block$
    /* BLOCK_AFTER_EDIT_LOCK */
    with auth as (
      select set_config('request.jwt.claim.sub', '15151515-1515-4515-8515-151515151515', false) as jwt
    )
    select public.joyheart_block_member('14141414-1414-4414-8414-141414141414')::text
    from auth
  $block$
);

do $$
declare
  v_edit_pid integer;
  v_block_pid integer;
  i integer := 0;
  v_blocked boolean;
begin
  loop
    select activity.pid into v_edit_pid
    from pg_stat_activity activity
    where activity.query like '%EDIT_PAIR_LOCK_FIRST%'
      and activity.state = 'active'
      and activity.pid <> pg_catalog.pg_backend_pid();
    select activity.pid into v_block_pid
    from pg_stat_activity activity
    where activity.query like '%BLOCK_AFTER_EDIT_LOCK%'
      and activity.state = 'active'
      and activity.pid <> pg_catalog.pg_backend_pid()
      and activity.wait_event = 'advisory';
    select v_edit_pid is not null
       and v_block_pid is not null
       and pg_catalog.pg_blocking_pids(v_block_pid) @> array[v_edit_pid]
       and exists (
         select 1
         from pg_locks held
         join pg_locks waiting
           on waiting.locktype = 'advisory'
          and waiting.classid = held.classid
          and waiting.objid = held.objid
          and waiting.objsubid = held.objsubid
          and held.granted
          and not waiting.granted
         where held.pid = v_edit_pid
           and waiting.pid = v_block_pid
       )
      into v_blocked;
    exit when v_blocked;
    i := i + 1;
    if i > 200 then
      raise exception 'Block did not wait for the edit pair lock';
    end if;
    perform pg_catalog.pg_sleep(0.05);
  end loop;
end
$$;

select dblink_exec('hold_edit_first', 'commit');
select * from dblink_get_result('run_edit_first') as edit_result(result text);
select * from dblink_get_result('run_block_second') as block_result(result text);
select dblink_disconnect('hold_edit_first');
select dblink_disconnect('run_edit_first');
select dblink_disconnect('run_block_second');

select set_config('request.jwt.claim.sub', '14141414-1414-4414-8414-141414141414', false);
set role authenticated;
do $$
begin
  begin
    perform public.joyheart_edit_message('30000000-0000-4000-8000-000000000020', 'Edited after the block committed');
    raise exception 'An edit was accepted after the block committed';
  exception when insufficient_privilege then
    if sqlerrm not like '%Conversation is unavailable%' then raise; end if;
  end;
end
$$;
reset role;

do $$
begin
  if (select status from public.profile_matches where id = '10000000-0000-4000-8000-000000000006') <> 'blocked' then
    raise exception 'Edit-first race did not end the match as blocked';
  end if;
  if not exists (
    select 1 from public.profile_blocks
    where blocker_id = '15151515-1515-4515-8515-151515151515'
      and blocked_id = '14141414-1414-4414-8414-141414141414'
  ) then
    raise exception 'Edit-first race did not keep the block row';
  end if;
  if (select body from public.messages where id = '30000000-0000-4000-8000-000000000020') <> 'Edited before the block' then
    raise exception 'The edit that held the pair lock did not commit';
  end if;
  if (select count(*) from private.joyheart_message_revisions where message_id = '30000000-0000-4000-8000-000000000020') <> 1
     or (select previous_body from private.joyheart_message_revisions where message_id = '30000000-0000-4000-8000-000000000020') <> 'Before block race' then
    raise exception 'Edit-first race recorded an unauthorized revision';
  end if;
end
$$;

select dblink_connect('hold_block_first', format('host=127.0.0.1 port=%s dbname=%s user=postgres', inet_server_port(), current_database()));
select dblink_connect('run_block_first', format('host=127.0.0.1 port=%s dbname=%s user=postgres', inet_server_port(), current_database()));
select dblink_connect('run_edit_second', format('host=127.0.0.1 port=%s dbname=%s user=postgres', inet_server_port(), current_database()));
select dblink_exec('hold_block_first', 'begin');
select *
from dblink(
  'hold_block_first',
  $hold$select id from public.profile_matches where id = '10000000-0000-4000-8000-000000000007' for update$hold$
) as held(id uuid);

select dblink_send_query(
  'run_block_first',
  $block$
    /* BLOCK_PAIR_LOCK_FIRST */
    with auth as (
      select set_config('request.jwt.claim.sub', '17171717-1717-4717-8717-171717171717', false) as jwt
    )
    select public.joyheart_block_member('16161616-1616-4616-8616-161616161616')::text
    from auth
  $block$
);

do $$
declare
  i integer := 0;
  v_ready boolean;
begin
  loop
    select exists (
      select 1
      from pg_stat_activity activity
      join pg_locks held on held.pid = activity.pid
      where activity.query like '%BLOCK_PAIR_LOCK_FIRST%'
        and activity.state = 'active'
        and activity.pid <> pg_catalog.pg_backend_pid()
        and activity.wait_event_type = 'Lock'
        and held.locktype = 'advisory'
        and held.granted
        and held.mode = 'ExclusiveLock'
    ) into v_ready;
    exit when v_ready;
    i := i + 1;
    if i > 200 then
      raise exception 'Block did not obtain the pair lock before the edit';
    end if;
    perform pg_catalog.pg_sleep(0.05);
  end loop;
end
$$;

select dblink_send_query(
  'run_edit_second',
  $edit$
    /* EDIT_WAITS_FOR_BLOCK */
    with auth as (
      select set_config('request.jwt.claim.sub', '16161616-1616-4616-8616-161616161616', false) as jwt
    )
    select public.joyheart_edit_message('30000000-0000-4000-8000-000000000021', 'Edited after the other block')::text
    from auth
  $edit$
);

do $$
declare
  v_block_pid integer;
  v_edit_pid integer;
  i integer := 0;
  v_blocked boolean;
begin
  loop
    select activity.pid into v_block_pid
    from pg_stat_activity activity
    where activity.query like '%BLOCK_PAIR_LOCK_FIRST%'
      and activity.state = 'active'
      and activity.pid <> pg_catalog.pg_backend_pid();
    select activity.pid into v_edit_pid
    from pg_stat_activity activity
    where activity.query like '%EDIT_WAITS_FOR_BLOCK%'
      and activity.state = 'active'
      and activity.pid <> pg_catalog.pg_backend_pid()
      and activity.wait_event = 'advisory';
    select v_block_pid is not null
       and v_edit_pid is not null
       and pg_catalog.pg_blocking_pids(v_edit_pid) @> array[v_block_pid]
       and exists (
         select 1
         from pg_locks held
         join pg_locks waiting
           on waiting.locktype = 'advisory'
          and waiting.classid = held.classid
          and waiting.objid = held.objid
          and waiting.objsubid = held.objsubid
          and held.granted
          and not waiting.granted
         where held.pid = v_block_pid
           and waiting.pid = v_edit_pid
       )
      into v_blocked;
    exit when v_blocked;
    i := i + 1;
    if i > 200 then
      raise exception 'Edit did not wait for the block pair lock';
    end if;
    perform pg_catalog.pg_sleep(0.05);
  end loop;
end
$$;

do $$
begin
  if exists (
    select 1 from private.joyheart_message_revisions
    where message_id = '30000000-0000-4000-8000-000000000021'
  ) then
    raise exception 'The waiting edit wrote a revision before the block committed';
  end if;
end
$$;

select dblink_exec('hold_block_first', 'commit');
select * from dblink_get_result('run_block_first') as block_result(result text);

do $$
begin
  if exists (select 1 from dblink_get_result('run_edit_second') as edit_result(result text)) then
    raise exception 'The edit completed after the block obtained the pair lock';
  end if;
exception when others then
  if sqlerrm like '%deadlock%' then
    raise exception 'Block-first race deadlocked';
  end if;
  if sqlerrm not like '%Conversation is unavailable%'
     and sqlerrm not like '%The edit completed after the block obtained the pair lock%' then
    raise;
  end if;
  if sqlerrm like '%The edit completed after the block obtained the pair lock%' then
    raise;
  end if;
end
$$;

select dblink_disconnect('hold_block_first');
select dblink_disconnect('run_block_first');
select dblink_disconnect('run_edit_second');

do $$
declare
  v_before bigint;
  v_after bigint;
begin
  if (select status from public.profile_matches where id = '10000000-0000-4000-8000-000000000007') <> 'blocked' then
    raise exception 'Block-first race did not end the match as blocked';
  end if;
  if not exists (
    select 1 from public.profile_blocks
    where blocker_id = '17171717-1717-4717-8717-171717171717'
      and blocked_id = '16161616-1616-4616-8616-161616161616'
  ) then
    raise exception 'Block-first race did not keep the block row';
  end if;
  if (select body from public.messages where id = '30000000-0000-4000-8000-000000000021') <> 'Before edit waits' then
    raise exception 'The rejected edit changed the message';
  end if;
  if exists (
    select 1 from private.joyheart_message_revisions
    where message_id = '30000000-0000-4000-8000-000000000021'
  ) then
    raise exception 'The rejected edit recorded a revision';
  end if;
  select deadlocks into v_after from pg_stat_database where datname = current_database();
  select before_count into v_before from joyheart_deadlock_snapshot;
  if v_after > v_before then
    raise exception 'Block versus edit deadlocked';
  end if;
end
$$;


