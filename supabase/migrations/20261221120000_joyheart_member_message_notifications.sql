-- Persistent member notifications for incoming messages.
-- Notification rows contain no message preview; message access remains governed by existing chat RLS.
create table if not exists public.member_notifications (
  id uuid primary key default gen_random_uuid(),
  recipient_id uuid not null references auth.users(id) on delete cascade,
  actor_id uuid references auth.users(id) on delete set null,
  message_id uuid references public.messages(id) on delete cascade,
  conversation_id uuid not null references public.conversations(id) on delete cascade,
  kind text not null check (kind in ('message')),
  title text not null default 'New message',
  created_at timestamptz not null default pg_catalog.now(),
  read_at timestamptz,
  constraint member_notifications_message_recipient_unique unique (message_id, recipient_id)
);

create index if not exists member_notifications_recipient_unread_idx
  on public.member_notifications(recipient_id, created_at desc)
  where read_at is null;

alter table public.member_notifications enable row level security;
alter table public.member_notifications force row level security;
revoke all on public.member_notifications from public, anon, authenticated;
grant select on public.member_notifications to authenticated;
grant update (read_at) on public.member_notifications to authenticated;

drop policy if exists member_notifications_read_own on public.member_notifications;
create policy member_notifications_read_own
  on public.member_notifications for select to authenticated
  using (recipient_id = (select auth.uid()));

create or replace function private.joyheart_guard_member_notification_update()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.id is distinct from old.id
    or new.recipient_id is distinct from old.recipient_id
    or new.actor_id is distinct from old.actor_id
    or new.message_id is distinct from old.message_id
    or new.conversation_id is distinct from old.conversation_id
    or new.kind is distinct from old.kind
    or new.title is distinct from old.title
    or new.created_at is distinct from old.created_at then
    raise exception 'JOYHEART_NOTIFICATION_IMMUTABLE' using errcode = '42501';
  end if;
  return new;
end;
$$;

alter function private.joyheart_guard_member_notification_update() owner to postgres;
revoke all on function private.joyheart_guard_member_notification_update() from public, anon, authenticated;

drop policy if exists member_notifications_mark_own_read on public.member_notifications;
create policy member_notifications_mark_own_read
  on public.member_notifications for update to authenticated
  using (recipient_id = (select auth.uid()))
  with check (recipient_id = (select auth.uid()));

drop trigger if exists member_notifications_guard_update on public.member_notifications;
create trigger member_notifications_guard_update
  before update on public.member_notifications
  for each row execute function private.joyheart_guard_member_notification_update();

create or replace function private.joyheart_create_message_notification()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_recipient uuid;
begin
  if new.deleted_at is not null then return new; end if;

  select case
    when m.member_low = new.sender_id then m.member_high
    else m.member_low
  end
  into v_recipient
  from public.conversations c
  join public.profile_matches m on m.id = c.match_id
  where c.id = new.conversation_id
    and m.status = 'active'
    and new.sender_id in (m.member_low, m.member_high)
    and not exists (
      select 1 from public.profile_blocks b
      where (b.blocker_id = m.member_low and b.blocked_id = m.member_high)
         or (b.blocker_id = m.member_high and b.blocked_id = m.member_low)
    );

  if v_recipient is null then return new; end if;

  if exists (
    select 1 from public.conversation_member_prefs p
    where p.user_id = v_recipient
      and p.conversation_id = new.conversation_id
      and p.notifications = 'muted'
  ) then return new; end if;

  insert into public.member_notifications (
    recipient_id, actor_id, message_id, conversation_id, kind, title
  ) values (
    v_recipient, new.sender_id, new.id, new.conversation_id, 'message', 'New message'
  )
  on conflict (message_id, recipient_id) do nothing;

  return new;
end;
$$;

alter function private.joyheart_create_message_notification() owner to postgres;
revoke all on function private.joyheart_create_message_notification() from public, anon, authenticated;

drop trigger if exists messages_create_member_notification on public.messages;
create trigger messages_create_member_notification
  after insert on public.messages
  for each row execute function private.joyheart_create_message_notification();

do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
     and not exists (
       select 1 from pg_publication_tables
       where pubname = 'supabase_realtime'
         and schemaname = 'public'
         and tablename = 'member_notifications'
     ) then
    alter publication supabase_realtime add table public.member_notifications;
  end if;
end;
$$;
