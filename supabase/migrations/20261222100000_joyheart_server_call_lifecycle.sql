-- JoyHeart server-mediated live call lifecycle.
-- Additive only. Do not apply to production until reviewed and explicitly approved.
-- The Worker authenticates with Supabase Auth first and supplies that verified
-- user id as p_actor_id. These RPCs are service_role-only; browser clients
-- cannot create, accept, reject, end, or authorize provider sessions directly.

begin;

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

  -- Serialize call creation with the same stable member-pair lock used by
  -- Communication V2 writes. Without this, two simultaneous invitations can
  -- both pass the active-call check before either inserts its row.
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

  -- Expire unanswered invitations after 60 seconds so a missed call
  -- cannot block a later call indefinitely.
  perform set_config('joyheart.v2_rpc_write', 'on', true);
  update public.call_sessions s
    set status = 'missed', updated_at = now(), ended_at = now()
    where s.conversation_id = p_conversation_id
      and s.status = 'ringing'
      and s.created_at < now() - interval '60 seconds';

  -- Prevent duplicate outstanding or active calls in the same conversation.
  if exists (
    select 1 from public.call_sessions s
    where s.conversation_id = p_conversation_id and s.status in ('ringing', 'active')
  ) then
    raise exception 'A call is already in progress' using errcode = '23505';
  end if;

  perform set_config('joyheart.v2_rpc_write', 'on', true);
  insert into public.call_sessions(conversation_id, caller_id, callee_id, call_type)
    values (p_conversation_id, p_actor_id, v_callee, p_call_type)
    returning call_sessions.id into v_id;

  return query
    select s.id, s.conversation_id, s.caller_id, s.callee_id, s.call_type, s.status
    from public.call_sessions s where s.id = v_id;
end;
$call$;
alter function private.joyheart_server_create_call_session(uuid,uuid,text) owner to postgres;

create or replace function private.joyheart_server_transition_call_session(
  p_session_id uuid,
  p_actor_id uuid,
  p_status text
) returns table(id uuid, conversation_id uuid, caller_id uuid, callee_id uuid, call_type text, status text)
language plpgsql volatile security definer set search_path = ''
as $call$
declare
  v_conversation_id uuid;
  v_session public.call_sessions%rowtype;
  v_pair record;
  v_allowed boolean;
begin
  if p_actor_id is null or p_status not in ('active', 'rejected', 'missed', 'ended') then
    raise exception 'Call unavailable' using errcode = '42501';
  end if;

  select s.conversation_id into v_conversation_id
    from public.call_sessions s where s.id = p_session_id;
  if v_conversation_id is null then
    raise exception 'Call unavailable' using errcode = '42501';
  end if;

  select * into v_pair
    from private.joyheart_server_voice_pair(v_conversation_id, p_actor_id);

  select s.* into v_session
    from public.call_sessions s
    where s.id = p_session_id and s.conversation_id = v_conversation_id
    for update;
  if v_session.id is null
     or p_actor_id not in (v_session.caller_id, v_session.callee_id) then
    raise exception 'Call unavailable' using errcode = '42501';
  end if;

  if v_session.status = 'ringing'
     and v_session.created_at < now() - interval '60 seconds' then
    perform set_config('joyheart.v2_rpc_write', 'on', true);
    update public.call_sessions s
      set status = 'missed', updated_at = now(), ended_at = now()
      where s.id = p_session_id and s.status = 'ringing';
    return query
      select s.id, s.conversation_id, s.caller_id, s.callee_id, s.call_type, s.status
      from public.call_sessions s where s.id = p_session_id;
    return;
  end if;

  if v_session.status = 'ringing' and p_status = 'ended' then
    if p_actor_id <> v_session.caller_id then
      raise exception 'Only the caller can cancel a ringing call' using errcode = '42501';
    end if;
  elsif v_session.status = 'ringing' and p_status in ('active', 'rejected', 'missed') then
    if p_actor_id <> v_session.callee_id then
      raise exception 'Only the invited member can answer or decline the call' using errcode = '42501';
    end if;
    if p_status = 'active' then
      select case when v_session.call_type = 'video' then
        (select count(*) = 2 from public.conversation_call_permissions p
          where p.conversation_id = v_conversation_id and p.permission = 'video')
      else
        (select count(*) = 2 from public.conversation_call_permissions p
          where p.conversation_id = v_conversation_id and p.permission in ('audio', 'video'))
      end into v_allowed;
      if not coalesce(v_allowed, false) then
        raise exception 'Call consent is no longer active' using errcode = '42501';
      end if;
    end if;
  elsif not (v_session.status = 'active' and p_status = 'ended') then
    raise exception 'Invalid call transition' using errcode = '42501';
  end if;

  perform set_config('joyheart.v2_rpc_write', 'on', true);
  update public.call_sessions s
    set status = p_status,
        updated_at = now(),
        started_at = case when p_status = 'active' then now() else started_at end,
        ended_at = case when p_status in ('ended', 'rejected', 'missed') then now() else ended_at end
    where s.id = p_session_id;

  return query
    select s.id, s.conversation_id, s.caller_id, s.callee_id, s.call_type, s.status
    from public.call_sessions s where s.id = p_session_id;
end;
$call$;
alter function private.joyheart_server_transition_call_session(uuid,uuid,text) owner to postgres;

create or replace function private.joyheart_server_authorize_call_session(
  p_session_id uuid,
  p_actor_id uuid
) returns table(id uuid, conversation_id uuid, caller_id uuid, callee_id uuid, call_type text, status text)
language plpgsql volatile security definer set search_path = ''
as $call$
declare
  v_conversation_id uuid;
  v_pair record;
begin
  if p_actor_id is null then
    raise exception 'Call unavailable' using errcode = '42501';
  end if;
  select s.conversation_id into v_conversation_id
    from public.call_sessions s where s.id = p_session_id;
  if v_conversation_id is null then
    raise exception 'Call unavailable' using errcode = '42501';
  end if;
  select * into v_pair
    from private.joyheart_server_voice_pair(v_conversation_id, p_actor_id);
  return query
    select s.id, s.conversation_id, s.caller_id, s.callee_id, s.call_type, s.status
    from public.call_sessions s
    where s.id = p_session_id
      and s.status = 'active'
      and p_actor_id in (s.caller_id, s.callee_id);
  if not found then
    raise exception 'Call unavailable' using errcode = '42501';
  end if;
end;
$call$;
alter function private.joyheart_server_authorize_call_session(uuid,uuid) owner to postgres;

revoke all on function private.joyheart_server_create_call_session(uuid,uuid,text),
  private.joyheart_server_transition_call_session(uuid,uuid,text),
  private.joyheart_server_authorize_call_session(uuid,uuid)
  from public, anon, authenticated;
grant execute on function private.joyheart_server_create_call_session(uuid,uuid,text),
  private.joyheart_server_transition_call_session(uuid,uuid,text),
  private.joyheart_server_authorize_call_session(uuid,uuid)
  to service_role;

create or replace function public.joyheart_server_create_call_session(uuid,uuid,text)
returns table(id uuid, conversation_id uuid, caller_id uuid, callee_id uuid, call_type text, status text)
language sql security invoker set search_path = ''
as $call$ select * from private.joyheart_server_create_call_session($1,$2,$3); $call$;
create or replace function public.joyheart_server_transition_call_session(uuid,uuid,text)
returns table(id uuid, conversation_id uuid, caller_id uuid, callee_id uuid, call_type text, status text)
language sql security invoker set search_path = ''
as $call$ select * from private.joyheart_server_transition_call_session($1,$2,$3); $call$;
create or replace function public.joyheart_server_authorize_call_session(uuid,uuid)
returns table(id uuid, conversation_id uuid, caller_id uuid, callee_id uuid, call_type text, status text)
language sql security invoker set search_path = ''
as $call$ select * from private.joyheart_server_authorize_call_session($1,$2); $call$;

revoke all on function public.joyheart_server_create_call_session(uuid,uuid,text),
  public.joyheart_server_transition_call_session(uuid,uuid,text),
  public.joyheart_server_authorize_call_session(uuid,uuid)
  from public, anon, authenticated;
grant execute on function public.joyheart_server_create_call_session(uuid,uuid,text),
  public.joyheart_server_transition_call_session(uuid,uuid,text),
  public.joyheart_server_authorize_call_session(uuid,uuid)
  to service_role;


-- Call discovery must re-check the current active, unblocked conversation pair.
-- The service role supplies the actor id only after the route verifies the session.
create or replace function private.joyheart_server_discover_call_session(
  p_conversation_id uuid,
  p_actor_id uuid
) returns table(
  id uuid, conversation_id uuid, caller_id uuid, callee_id uuid,
  call_type text, status text, created_at timestamptz, updated_at timestamptz
)
language plpgsql volatile security definer set search_path = ''
as $call$
declare v_pair record;
begin
  if p_actor_id is null then
    raise exception 'Call unavailable' using errcode = '42501';
  end if;
  select * into v_pair
    from private.joyheart_server_voice_pair(p_conversation_id, p_actor_id);
  return query
    select s.id, s.conversation_id, s.caller_id, s.callee_id,
           s.call_type, s.status, s.created_at, s.updated_at
    from public.call_sessions s
    where s.conversation_id = p_conversation_id
      and s.status in ('ringing', 'active')
      and p_actor_id in (s.caller_id, s.callee_id)
    order by s.created_at desc
    limit 1;
end;
$call$;
alter function private.joyheart_server_discover_call_session(uuid,uuid) owner to postgres;

revoke all on function private.joyheart_server_discover_call_session(uuid,uuid)
  from public, anon, authenticated;
grant execute on function private.joyheart_server_discover_call_session(uuid,uuid)
  to service_role;

create or replace function public.joyheart_server_discover_call_session(uuid,uuid)
returns table(
  id uuid, conversation_id uuid, caller_id uuid, callee_id uuid,
  call_type text, status text, created_at timestamptz, updated_at timestamptz
)
language sql security invoker set search_path = ''
as $call$ select * from private.joyheart_server_discover_call_session($1,$2); $call$;
revoke all on function public.joyheart_server_discover_call_session(uuid,uuid)
  from public, anon, authenticated;
grant execute on function public.joyheart_server_discover_call_session(uuid,uuid)
  to service_role;

commit;
