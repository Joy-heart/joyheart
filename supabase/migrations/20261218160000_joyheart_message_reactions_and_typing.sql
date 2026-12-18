-- Message reactions and private typing presence.
-- Do not apply to production until approved.
-- Typing is not stored as a message. Reaction rows are not safety evidence.
-- Soft-deleting a message removes its reactions. Message bodies and evidence stay untouched.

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

create or replace function private.joyheart_member_can_read_message(p_message_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.messages msg
    where msg.id = p_message_id
      and msg.deleted_at is null
      and private.joyheart_member_in_active_conversation(msg.conversation_id)
  );
$$;

create or replace function private.joyheart_typing_topic_allowed(p_topic text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select p_topic is not null
    and pg_catalog.regexp_like(p_topic, '^joyheart-typing:[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$')
    and private.joyheart_member_in_active_conversation(pg_catalog.split_part(p_topic, ':', 2)::uuid);
$$;

alter function private.joyheart_member_in_active_conversation(uuid) owner to postgres;
alter function private.joyheart_member_can_read_message(uuid) owner to postgres;
alter function private.joyheart_typing_topic_allowed(text) owner to postgres;
revoke all on function private.joyheart_member_in_active_conversation(uuid) from public, anon;
revoke all on function private.joyheart_member_can_read_message(uuid) from public, anon;
revoke all on function private.joyheart_typing_topic_allowed(text) from public, anon;
grant execute on function private.joyheart_member_in_active_conversation(uuid) to authenticated;
grant execute on function private.joyheart_member_can_read_message(uuid) to authenticated;
grant execute on function private.joyheart_typing_topic_allowed(text) to authenticated;

create table if not exists public.message_reactions (
  message_id uuid not null references public.messages(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  conversation_id uuid not null references public.conversations(id) on delete cascade,
  reaction text not null check (reaction in ('heart', 'love', 'adore', 'laugh', 'surprise', 'sad', 'up', 'down')),
  created_at timestamptz not null default pg_catalog.now(),
  updated_at timestamptz not null default pg_catalog.now(),
  primary key (message_id, user_id)
);

create index if not exists message_reactions_conversation_idx
  on public.message_reactions(conversation_id);

alter table public.message_reactions replica identity full;
alter table public.message_reactions enable row level security;
alter table public.message_reactions force row level security;
revoke all on public.message_reactions from public, anon, authenticated;
grant select, insert, update, delete on public.message_reactions to authenticated;

drop policy if exists message_reactions_read on public.message_reactions;
create policy message_reactions_read
  on public.message_reactions
  for select
  to authenticated
  using (private.joyheart_member_can_read_message(message_id));

drop policy if exists message_reactions_insert on public.message_reactions;
create policy message_reactions_insert
  on public.message_reactions
  for insert
  to authenticated
  with check (
    user_id = (select auth.uid())
    and private.joyheart_member_can_read_message(message_id)
  );

drop policy if exists message_reactions_update on public.message_reactions;
create policy message_reactions_update
  on public.message_reactions
  for update
  to authenticated
  using (user_id = (select auth.uid()) and private.joyheart_member_can_read_message(message_id))
  with check (user_id = (select auth.uid()) and private.joyheart_member_can_read_message(message_id));

drop policy if exists message_reactions_delete on public.message_reactions;
create policy message_reactions_delete
  on public.message_reactions
  for delete
  to authenticated
  using (user_id = (select auth.uid()) and private.joyheart_member_can_read_message(message_id));

create or replace function private.joyheart_guard_message_reaction()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_conversation uuid;
  v_deleted timestamptz;
begin
  if tg_op = 'UPDATE' and (new.message_id is distinct from old.message_id or new.user_id is distinct from old.user_id) then
    raise exception 'JOYHEART_REACTION_IDENTITY' using errcode = '42501';
  end if;
  if new.user_id is distinct from (select auth.uid()) then
    raise exception 'JOYHEART_REACTION_OWNER' using errcode = '42501';
  end if;
  select msg.conversation_id, msg.deleted_at
    into v_conversation, v_deleted
  from public.messages msg
  where msg.id = new.message_id;
  if v_conversation is null or v_deleted is not null or not private.joyheart_member_in_active_conversation(v_conversation) then
    raise exception 'JOYHEART_REACTION_UNAVAILABLE' using errcode = '42501';
  end if;
  if new.reaction not in ('heart', 'love', 'adore', 'laugh', 'surprise', 'sad', 'up', 'down') then
    raise exception 'JOYHEART_REACTION_VALUE' using errcode = '22023';
  end if;
  new.conversation_id := v_conversation;
  new.updated_at := pg_catalog.now();
  return new;
end;
$$;

alter function private.joyheart_guard_message_reaction() owner to postgres;
revoke all on function private.joyheart_guard_message_reaction() from public, anon;
grant execute on function private.joyheart_guard_message_reaction() to authenticated;

drop trigger if exists message_reactions_guard on public.message_reactions;
create trigger message_reactions_guard
  before insert or update on public.message_reactions
  for each row execute function private.joyheart_guard_message_reaction();

create or replace function private.joyheart_clear_message_reactions()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.deleted_at is not null and old.deleted_at is null then
    delete from public.message_reactions where message_id = new.id;
  end if;
  return new;
end;
$$;

alter function private.joyheart_clear_message_reactions() owner to postgres;
revoke all on function private.joyheart_clear_message_reactions() from public, anon, authenticated;

drop trigger if exists messages_clear_reactions on public.messages;
create trigger messages_clear_reactions
  after update on public.messages
  for each row execute function private.joyheart_clear_message_reactions();

do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
     and to_regclass('public.message_reactions') is not null
     and not exists (
       select 1 from pg_publication_tables
       where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'message_reactions'
     ) then
    alter publication supabase_realtime add table public.message_reactions;
  end if;
end
$$;

-- Private presence only. Broadcast and persisted realtime messages are not authorized.
-- realtime.messages is a managed Supabase table. This migration does not enable
-- row security, force row security, or change that table's owner. Production
-- already has row security enabled there. These policies only add private presence.
do $joyheart_typing_policy$
begin
  if to_regclass('realtime.messages') is null then
    raise notice 'JOYHEART_TYPING_POLICIES_SKIPPED';
    return;
  end if;
  execute 'drop policy if exists joyheart_typing_receive on realtime.messages';
  execute 'drop policy if exists joyheart_typing_send on realtime.messages';
  execute $policy$
    create policy joyheart_typing_receive
      on realtime.messages
      for select
      to authenticated
      using (
        realtime.messages.extension = 'presence'
        and private.joyheart_typing_topic_allowed((select realtime.topic()))
      )
  $policy$;
  execute $policy$
    create policy joyheart_typing_send
      on realtime.messages
      for insert
      to authenticated
      with check (
        realtime.messages.extension = 'presence'
        and private.joyheart_typing_topic_allowed((select realtime.topic()))
      )
  $policy$;
end
$joyheart_typing_policy$;
