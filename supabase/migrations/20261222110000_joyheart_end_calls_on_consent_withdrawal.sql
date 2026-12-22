-- End live calls immediately when either member withdraws the consent required
-- by the active call. This is additive and must be applied only after review.
begin;

-- A caller may cancel a ringing invitation. The original V2 guard allowed
-- ringing -> active/rejected/missed but omitted the caller's explicit cancel
-- transition (ringing -> ended), which made the API cancellation path fail.
create or replace function private.joyheart_v2_write_guard()
returns trigger
language plpgsql
security definer
set search_path = ''
as $guard$
begin
  if current_setting('joyheart.v2_rpc_write', true) is distinct from 'on' then
    raise exception 'Use the approved conversation action' using errcode = '42501';
  end if;
  if tg_table_name = 'call_sessions' and tg_op = 'UPDATE' then
    if not (
      (old.status = 'ringing' and new.status in ('active', 'rejected', 'missed', 'ended'))
      or (old.status = 'active' and new.status = 'ended')
      or (old.status = new.status)
    ) then
      raise exception 'Invalid call-session transition' using errcode = '22023';
    end if;
  end if;
  if tg_op = 'DELETE' then
    return old;
  end if;
  return new;
end;
$guard$;
alter function private.joyheart_v2_write_guard() owner to postgres;
revoke all on function private.joyheart_v2_write_guard() from public, anon, authenticated, service_role;

create or replace function private.joyheart_end_calls_on_consent_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $consent$
declare
  v_conversation_id uuid;
  v_end_video_only boolean := false;
  v_end_all boolean := false;
begin
  if tg_op = 'DELETE' then
    v_conversation_id := old.conversation_id;
    v_end_all := old.permission in ('audio', 'video');
  else
    v_conversation_id := new.conversation_id;
    v_end_all := old.permission in ('audio', 'video') and new.permission = 'none';
    v_end_video_only := old.permission = 'video' and new.permission = 'audio';
  end if;

  if v_end_all or v_end_video_only then
    -- The call_sessions write guard permits only approved lifecycle writes.
    perform pg_catalog.set_config('joyheart.v2_rpc_write', 'on', true);

    update public.call_sessions
       set status = 'ended',
           updated_at = now(),
           ended_at = now()
     where conversation_id = v_conversation_id
       and status in ('ringing', 'active')
       and (v_end_all or call_type = 'video');
  end if;

  if tg_op = 'DELETE' then
    return old;
  end if;
  return new;
end;
$consent$;

alter function private.joyheart_end_calls_on_consent_change() owner to postgres;
revoke all on function private.joyheart_end_calls_on_consent_change() from public, anon, authenticated, service_role;

drop trigger if exists conversation_call_permissions_end_calls on public.conversation_call_permissions;
create trigger conversation_call_permissions_end_calls
after update of permission or delete on public.conversation_call_permissions
for each row
execute function private.joyheart_end_calls_on_consent_change();


-- Blocking or closing the underlying match must also terminate live media.
create or replace function private.joyheart_end_calls_for_block()
returns trigger
language plpgsql
security definer
set search_path = ''
as $block$
begin
  perform pg_catalog.set_config('joyheart.v2_rpc_write', 'on', true);
  update public.call_sessions
     set status = 'ended',
         updated_at = now(),
         ended_at = now()
   where status in ('ringing', 'active')
     and (
       (caller_id = new.blocker_id and callee_id = new.blocked_id)
       or (caller_id = new.blocked_id and callee_id = new.blocker_id)
     );
  return new;
end;
$block$;
alter function private.joyheart_end_calls_for_block() owner to postgres;
revoke all on function private.joyheart_end_calls_for_block() from public, anon, authenticated, service_role;

drop trigger if exists profile_blocks_end_live_calls on public.profile_blocks;
create trigger profile_blocks_end_live_calls
after insert on public.profile_blocks
for each row execute function private.joyheart_end_calls_for_block();

create or replace function private.joyheart_end_calls_for_inactive_match()
returns trigger
language plpgsql
security definer
set search_path = ''
as $match$
begin
  if old.status = 'active' and new.status <> 'active' then
    perform pg_catalog.set_config('joyheart.v2_rpc_write', 'on', true);
    update public.call_sessions s
       set status = 'ended',
           updated_at = now(),
           ended_at = now()
      from public.conversations c
     where c.id = s.conversation_id
       and c.match_id = new.id
       and s.status in ('ringing', 'active');
  end if;
  return new;
end;
$match$;
alter function private.joyheart_end_calls_for_inactive_match() owner to postgres;
revoke all on function private.joyheart_end_calls_for_inactive_match() from public, anon, authenticated, service_role;

drop trigger if exists profile_matches_end_live_calls on public.profile_matches;
create trigger profile_matches_end_live_calls
after update of status on public.profile_matches
for each row execute function private.joyheart_end_calls_for_inactive_match();


-- Active calls use a server heartbeat. If both browsers disappear without
-- sending an end event, the next invitation safely expires the orphaned row.
create or replace function private.joyheart_server_create_call_session(
  p_conversation_id uuid,
  p_actor_id uuid,
  p_call_type text
) returns table(id uuid, conversation_id uuid, caller_id uuid, callee_id uuid, call_type text, status text)
language plpgsql volatile security definer set search_path = ''
as $call$
declare
  v_pair record;
  v_callee uuid;
  v_allowed boolean;
  v_id uuid;
begin
  if p_actor_id is null or p_call_type not in ('audio', 'video') then
    raise exception 'Call unavailable' using errcode = '42501';
  end if;

  select * into v_pair
    from private.joyheart_server_voice_pair(p_conversation_id, p_actor_id);
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(v_pair.member_low::text || ':' || v_pair.member_high::text, 481516)
  );

  select user_id into v_callee
    from public.conversation_call_permissions p
    where p.conversation_id = p_conversation_id and p.user_id <> p_actor_id;

  select case when p_call_type = 'video' then
    (select count(*) = 2 from public.conversation_call_permissions p
      where p.conversation_id = p_conversation_id and p.permission = 'video')
  else
    (select count(*) = 2 from public.conversation_call_permissions p
      where p.conversation_id = p_conversation_id and p.permission in ('audio', 'video'))
  end into v_allowed;

  if v_callee is null or not coalesce(v_allowed, false) then
    raise exception 'Both members must enable this call type' using errcode = '42501';
  end if;

  -- Limit repeated call invitations in one conversation to reduce harassment.
  if (
    select count(*) from public.call_sessions s
     where s.conversation_id = p_conversation_id
       and s.caller_id = p_actor_id
       and s.created_at > now() - interval '5 minutes'
  ) >= 5 then
    raise exception 'Too many call attempts. Please wait before calling again' using errcode = 'P0001';
  end if;

  perform set_config('joyheart.v2_rpc_write', 'on', true);
  update public.call_sessions s
     set status = 'missed', updated_at = now(), ended_at = now()
   where s.conversation_id = p_conversation_id
     and s.status = 'ringing'
     and s.created_at < now() - interval '60 seconds';

  update public.call_sessions s
     set status = 'ended', updated_at = now(), ended_at = now()
   where s.conversation_id = p_conversation_id
     and s.status = 'active'
     and s.updated_at < now() - interval '2 minutes';

  if exists (
    select 1 from public.call_sessions s
    where s.conversation_id = p_conversation_id and s.status in ('ringing', 'active')
  ) then
    raise exception 'A call is already in progress' using errcode = '23505';
  end if;

  insert into public.call_sessions(conversation_id, caller_id, callee_id, call_type)
    values (p_conversation_id, p_actor_id, v_callee, p_call_type)
    returning call_sessions.id into v_id;

  return query
    select s.id, s.conversation_id, s.caller_id, s.callee_id, s.call_type, s.status
    from public.call_sessions s where s.id = v_id;
end;
$call$;
alter function private.joyheart_server_create_call_session(uuid,uuid,text) owner to postgres;

create or replace function private.joyheart_server_heartbeat_call_session(
  p_session_id uuid,
  p_actor_id uuid
) returns boolean
language plpgsql volatile security definer set search_path = ''
as $heartbeat$
declare
  v_conversation_id uuid;
  v_pair record;
begin
  if p_actor_id is null then
    raise exception 'Call unavailable' using errcode = '42501';
  end if;

  select s.conversation_id into v_conversation_id
    from public.call_sessions s
   where s.id = p_session_id
     and s.status = 'active'
     and p_actor_id in (s.caller_id, s.callee_id);
  if v_conversation_id is null then
    raise exception 'Call unavailable' using errcode = '42501';
  end if;

  select * into v_pair
    from private.joyheart_server_voice_pair(v_conversation_id, p_actor_id);

  perform set_config('joyheart.v2_rpc_write', 'on', true);
  update public.call_sessions
     set updated_at = now()
   where id = p_session_id
     and status = 'active'
     and p_actor_id in (caller_id, callee_id);

  if not found then
    raise exception 'Call unavailable' using errcode = '42501';
  end if;
  return true;
end;
$heartbeat$;
alter function private.joyheart_server_heartbeat_call_session(uuid,uuid) owner to postgres;

revoke all on function private.joyheart_server_heartbeat_call_session(uuid,uuid)
  from public, anon, authenticated, service_role;
grant execute on function private.joyheart_server_heartbeat_call_session(uuid,uuid)
  to service_role;

create or replace function public.joyheart_server_heartbeat_call_session(uuid,uuid)
returns boolean
language sql security invoker set search_path = ''
as $heartbeat$ select private.joyheart_server_heartbeat_call_session($1,$2); $heartbeat$;
revoke all on function public.joyheart_server_heartbeat_call_session(uuid,uuid)
  from public, anon, authenticated, service_role;
grant execute on function public.joyheart_server_heartbeat_call_session(uuid,uuid)
  to service_role;


commit;
