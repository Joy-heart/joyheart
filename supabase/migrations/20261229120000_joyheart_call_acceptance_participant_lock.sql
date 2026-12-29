-- Serialize call acceptance against invitation creation for the same participants.
-- Both paths acquire participant advisory locks in the same deterministic order.
begin;

create or replace function private.joyheart_server_transition_call_session(
  p_session_id uuid,
  p_actor_id uuid,
  p_status text
) returns table(id uuid,conversation_id uuid,caller_id uuid,callee_id uuid,call_type text,status text)
language plpgsql volatile security definer set search_path=''
as $transition$
declare
  v_session public.call_sessions%rowtype;
  v_pair record;
  v_first uuid;
  v_second uuid;
begin
  if p_actor_id is null or p_status not in ('active','rejected','missed','ended') then
    raise exception 'Call unavailable' using errcode='42501';
  end if;

  -- Read participant identities without taking the row lock first. Participant
  -- locks are the common serialization boundary shared with call creation.
  select s.* into v_session
    from public.call_sessions s
   where s.id=p_session_id;
  if v_session.id is null
     or p_actor_id not in (v_session.caller_id,v_session.callee_id) then
    raise exception 'Call unavailable' using errcode='42501';
  end if;

  -- Acquire the same pair lock used internally by voice_pair before
  -- participant locks. Creation follows this exact lock order too, avoiding
  -- a pair-lock/member-lock deadlock between create and answer transactions.
  select * into v_pair
    from private.joyheart_server_voice_pair(v_session.conversation_id,p_actor_id);
  if v_pair.member_low is distinct from least(v_session.caller_id,v_session.callee_id)
     or v_pair.member_high is distinct from greatest(v_session.caller_id,v_session.callee_id) then
    raise exception 'Call unavailable' using errcode='42501';
  end if;

  if v_session.caller_id::text < v_session.callee_id::text then
    v_first:=v_session.caller_id; v_second:=v_session.callee_id;
  else
    v_first:=v_session.callee_id; v_second:=v_session.caller_id;
  end if;
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('joyheart-call-member:'||v_first::text,481516)
  );
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('joyheart-call-member:'||v_second::text,481516)
  );

  -- Revalidate the matched pair and call row after acquiring both locks.
  select * into v_pair
    from private.joyheart_server_voice_pair(v_session.conversation_id,p_actor_id);
  if v_pair.member_low is distinct from least(v_session.caller_id,v_session.callee_id)
     or v_pair.member_high is distinct from greatest(v_session.caller_id,v_session.callee_id) then
    raise exception 'Call unavailable' using errcode='42501';
  end if;

  select s.* into v_session
    from public.call_sessions s
   where s.id=p_session_id
     and s.conversation_id=v_session.conversation_id
   for update;
  if v_session.id is null
     or p_actor_id not in (v_session.caller_id,v_session.callee_id) then
    raise exception 'Call unavailable' using errcode='42501';
  end if;

  if v_session.status='ringing' and v_session.created_at < now()-interval '30 seconds' then
    perform set_config('joyheart.v2_rpc_write','on',true);
    update public.call_sessions s
       set status='missed',updated_at=now(),ended_at=now()
     where s.id=p_session_id and s.status='ringing';
    return query select s.id,s.conversation_id,s.caller_id,s.callee_id,s.call_type,s.status
      from public.call_sessions s where s.id=p_session_id;
    return;
  end if;

  if v_session.status='ringing' and p_status='ended' then
    if p_actor_id<>v_session.caller_id then
      raise exception 'Only the caller can cancel a ringing call' using errcode='42501';
    end if;
  elsif v_session.status='ringing' and p_status in ('active','rejected','missed') then
    if p_actor_id<>v_session.callee_id then
      raise exception 'Only the invited member can answer or decline the call' using errcode='42501';
    end if;
  elsif not (v_session.status='active' and p_status='ended') then
    raise exception 'Invalid call transition' using errcode='42501';
  end if;

  -- Clear stale invitations and heartbeat-expired active calls for these
  -- participants before the global busy check, matching create-call behavior.
  perform set_config('joyheart.v2_rpc_write','on',true);
  update public.call_sessions s
     set status='missed',updated_at=now(),ended_at=now()
   where s.id<>p_session_id
     and s.status='ringing'
     and s.created_at < now()-interval '30 seconds'
     and (s.caller_id in (v_session.caller_id,v_session.callee_id)
       or s.callee_id in (v_session.caller_id,v_session.callee_id));

  update public.call_sessions s
     set status='ended',updated_at=now(),ended_at=now()
   where s.id<>p_session_id
     and s.status='active'
     and s.updated_at < now()-interval '2 minutes'
     and (s.caller_id in (v_session.caller_id,v_session.callee_id)
       or s.callee_id in (v_session.caller_id,v_session.callee_id));

  -- Acceptance is serialized with create-call. A member cannot accept one
  -- invitation while either participant is already busy in another call.
  if p_status='active' and exists (
    select 1
      from public.call_sessions s
     where s.id<>p_session_id
       and s.status in ('ringing','active')
       and (s.caller_id in (v_session.caller_id,v_session.callee_id)
         or s.callee_id in (v_session.caller_id,v_session.callee_id))
  ) then
    raise exception 'A call is already in progress' using errcode='23505';
  end if;

  perform set_config('joyheart.v2_rpc_write','on',true);
  update public.call_sessions s
     set status=p_status,updated_at=now(),
         started_at=case when p_status='active' then now() else started_at end,
         ended_at=case when p_status in ('ended','rejected','missed') then now() else ended_at end
   where s.id=p_session_id;
  return query select s.id,s.conversation_id,s.caller_id,s.callee_id,s.call_type,s.status
    from public.call_sessions s where s.id=p_session_id;
end;
$transition$;
alter function private.joyheart_server_transition_call_session(uuid,uuid,text) owner to postgres;

-- Reassert the existing server-only execution boundary; no table policies/grants.
revoke all on function private.joyheart_server_transition_call_session(uuid,uuid,text)
  from public,anon,authenticated,service_role;
grant execute on function private.joyheart_server_transition_call_session(uuid,uuid,text)
  to service_role;
revoke all on function public.joyheart_server_transition_call_session(uuid,uuid,text)
  from public,anon,authenticated,service_role;
grant execute on function public.joyheart_server_transition_call_session(uuid,uuid,text)
  to service_role;

notify pgrst,'reload schema';
commit;
