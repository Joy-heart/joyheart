-- Add incoming call invitations to the existing private member notification and Web Push pipeline.
-- Call invitations are derived from server-created call_sessions rows, never from client-supplied recipients.

begin;

alter table public.member_notifications
  add column if not exists call_session_id uuid references public.call_sessions(id) on delete cascade;

alter table public.member_notifications
  drop constraint if exists member_notifications_kind_check;
alter table public.member_notifications
  add constraint member_notifications_kind_check check (kind in ('message', 'call'));

create unique index if not exists member_notifications_call_recipient_unique
  on public.member_notifications(call_session_id, recipient_id)
  where call_session_id is not null;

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
    or new.call_session_id is distinct from old.call_session_id
    or new.kind is distinct from old.kind
    or (new.title is distinct from old.title and auth.uid() is not null)
    or new.created_at is distinct from old.created_at then
    raise exception 'JOYHEART_NOTIFICATION_IMMUTABLE' using errcode = '42501';
  end if;
  return new;
end;
$$;
alter function private.joyheart_guard_member_notification_update() owner to postgres;
revoke all on function private.joyheart_guard_member_notification_update() from public, anon, authenticated;

create or replace function private.joyheart_create_call_notification()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.status <> 'ringing' then return new; end if;

  if exists (
    select 1
    from public.conversations c
    join public.profile_matches m on m.id = c.match_id
    where c.id = new.conversation_id
      and m.status = 'active'
      and new.caller_id in (m.member_low, m.member_high)
      and new.callee_id in (m.member_low, m.member_high)
      and new.caller_id <> new.callee_id
      and not exists (
        select 1 from public.profile_blocks b
        where (b.blocker_id = m.member_low and b.blocked_id = m.member_high)
           or (b.blocker_id = m.member_high and b.blocked_id = m.member_low)
      )
  ) then
    insert into public.member_notifications (
      recipient_id, actor_id, conversation_id, call_session_id, kind, title
    ) values (
      new.callee_id, new.caller_id, new.conversation_id, new.id, 'call', 'JoyHeart call'
    )
    on conflict (call_session_id, recipient_id) where call_session_id is not null do nothing;
  end if;

  return new;
end;
$$;
alter function private.joyheart_create_call_notification() owner to postgres;
revoke all on function private.joyheart_create_call_notification() from public, anon, authenticated;

drop trigger if exists call_sessions_create_member_notification on public.call_sessions;
create trigger call_sessions_create_member_notification
  after insert on public.call_sessions
  for each row execute function private.joyheart_create_call_notification();

create or replace function private.joyheart_sync_call_notification_status()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.status is distinct from old.status
     and new.status in ('missed', 'rejected', 'ended') then
    update public.member_notifications
      set title = case
        when new.status = 'missed' then 'Missed ' || new.call_type || ' call'
        when new.status = 'rejected' then 'Declined ' || new.call_type || ' call'
        when old.status = 'ringing' then 'Cancelled ' || new.call_type || ' call'
        else 'Ended ' || new.call_type || ' call'
      end
      where call_session_id = new.id and kind = 'call';
  end if;
  return new;
end;
$$;
alter function private.joyheart_sync_call_notification_status() owner to postgres;
revoke all on function private.joyheart_sync_call_notification_status() from public, anon, authenticated;

drop trigger if exists call_sessions_sync_member_notification on public.call_sessions;
create trigger call_sessions_sync_member_notification
  after update of status on public.call_sessions
  for each row execute function private.joyheart_sync_call_notification_status();


-- Expire unanswered invitations when a participant next checks call state.
-- This records a missed call and updates the persistent notification even if
-- nobody starts another call in the same conversation.
create or replace function private.joyheart_server_expire_call_session(p_session_id uuid)
returns boolean
language plpgsql
security definer
set search_path = ''
as $
declare
  v_call public.call_sessions%rowtype;
begin
  select * into v_call
    from public.call_sessions
    where id = p_session_id
    for update;
  if not found then return false; end if;
  if v_call.status <> 'ringing' or v_call.created_at >= now() - interval '60 seconds' then
    return false;
  end if;

  perform set_config('joyheart.v2_rpc_write', 'on', true);
  update public.call_sessions
    set status = 'missed', updated_at = now(), ended_at = now()
    where id = p_session_id and status = 'ringing';
  return found;
end;
$;
alter function private.joyheart_server_expire_call_session(uuid) owner to postgres;
revoke all on function private.joyheart_server_expire_call_session(uuid) from public, anon, authenticated;
grant execute on function private.joyheart_server_expire_call_session(uuid) to service_role;

create or replace function public.joyheart_server_expire_call_session(uuid)
returns boolean
language sql
security invoker
set search_path = ''
as $ select private.joyheart_server_expire_call_session($1); $;
revoke all on function public.joyheart_server_expire_call_session(uuid) from public, anon, authenticated;
grant execute on function public.joyheart_server_expire_call_session(uuid) to service_role;

commit;
