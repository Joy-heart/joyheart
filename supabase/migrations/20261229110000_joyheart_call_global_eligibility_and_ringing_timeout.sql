-- Harden call invitation creation across conversations and align all ringing expiry
-- with the product's 30-second unanswered-call window.
-- Existing voice_pair remains the authority for active match membership and blocks.
-- Answer remains the explicit consent action; this does not revive legacy opt-in rows.
begin;

create or replace function private.joyheart_server_create_call_session(
  p_conversation_id uuid,
  p_actor_id uuid,
  p_call_type text
) returns table(id uuid, conversation_id uuid, caller_id uuid, callee_id uuid, call_type text, status text)
language plpgsql volatile security definer set search_path=''
as $call$
declare
  v_pair record;
  v_callee uuid;
  v_id uuid;
  v_first uuid;
  v_second uuid;
  v_attempts integer;
begin
  if p_actor_id is null or p_call_type not in ('audio','video') then
    raise exception 'Call unavailable' using errcode='42501';
  end if;

  select * into v_pair
    from private.joyheart_server_voice_pair(p_conversation_id,p_actor_id);

  if p_actor_id=v_pair.member_low then
    v_callee:=v_pair.member_high;
  elsif p_actor_id=v_pair.member_high then
    v_callee:=v_pair.member_low;
  else
    raise exception 'Call unavailable' using errcode='42501';
  end if;

  -- Lock both members in deterministic order so either member can only be
  -- allocated to one call at a time, even across different conversations.
  if v_pair.member_low::text < v_pair.member_high::text then
    v_first:=v_pair.member_low; v_second:=v_pair.member_high;
  else
    v_first:=v_pair.member_high; v_second:=v_pair.member_low;
  end if;
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('joyheart-call-member:'||v_first::text,481516)
  );
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('joyheart-call-member:'||v_second::text,481516)
  );

  -- Revalidate the pair after waiting for locks; a block or inactive match
  -- created while waiting must prevent the invitation.
  select * into v_pair
    from private.joyheart_server_voice_pair(p_conversation_id,p_actor_id);
  if p_actor_id=v_pair.member_low then v_callee:=v_pair.member_high;
  elsif p_actor_id=v_pair.member_high then v_callee:=v_pair.member_low;
  else raise exception 'Call unavailable' using errcode='42501'; end if;

  perform set_config('joyheart.v2_rpc_write','on',true);

  -- Expire only stale calls involving these two members before checking
  -- global busy state. Heartbeat remains the active-call liveness signal.
  update public.call_sessions s
     set status='missed',updated_at=now(),ended_at=now()
   where s.status='ringing'
     and s.created_at < now()-interval '30 seconds'
     and (s.caller_id in (p_actor_id,v_callee) or s.callee_id in (p_actor_id,v_callee));

  update public.call_sessions s
     set status='ended',updated_at=now(),ended_at=now()
   where s.status='active'
     and s.updated_at < now()-interval '2 minutes'
     and (s.caller_id in (p_actor_id,v_callee) or s.callee_id in (p_actor_id,v_callee));

  -- Rate limit invitation creation per caller across every conversation,
  -- preventing easy bypass by switching chats. Five attempts per five minutes.
  select count(*) into v_attempts
    from public.call_sessions s
   where s.caller_id=p_actor_id
     and s.created_at > now()-interval '5 minutes';
  if v_attempts >= 5 then
    raise exception 'Too many call attempts. Please wait a few minutes' using errcode='P0001';
  end if;

  -- Both participants must be globally free, not merely free in this chat.
  if exists (
    select 1 from public.call_sessions s
     where s.status in ('ringing','active')
       and (s.caller_id in (p_actor_id,v_callee) or s.callee_id in (p_actor_id,v_callee))
  ) then
    raise exception 'A call is already in progress' using errcode='23505';
  end if;

  insert into public.call_sessions(conversation_id,caller_id,callee_id,call_type)
    values(p_conversation_id,p_actor_id,v_callee,p_call_type)
    returning call_sessions.id into v_id;

  return query
    select s.id,s.conversation_id,s.caller_id,s.callee_id,s.call_type,s.status
      from public.call_sessions s where s.id=v_id;
end;
$call$;
alter function private.joyheart_server_create_call_session(uuid,uuid,text) owner to postgres;

create or replace function private.joyheart_server_transition_call_session(
  p_session_id uuid,
  p_actor_id uuid,
  p_status text
) returns table(id uuid,conversation_id uuid,caller_id uuid,callee_id uuid,call_type text,status text)
language plpgsql volatile security definer set search_path=''
as $transition$
declare
  v_conversation_id uuid;
  v_session public.call_sessions%rowtype;
  v_pair record;
begin
  if p_actor_id is null or p_status not in ('active','rejected','missed','ended') then
    raise exception 'Call unavailable' using errcode='42501';
  end if;
  select s.conversation_id into v_conversation_id
    from public.call_sessions s where s.id=p_session_id;
  if v_conversation_id is null then
    raise exception 'Call unavailable' using errcode='42501';
  end if;
  select * into v_pair from private.joyheart_server_voice_pair(v_conversation_id,p_actor_id);
  select s.* into v_session from public.call_sessions s
   where s.id=p_session_id and s.conversation_id=v_conversation_id for update;
  if v_session.id is null or p_actor_id not in (v_session.caller_id,v_session.callee_id) then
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

create or replace function private.joyheart_server_expire_call_session(
  p_session_id uuid
) returns boolean
language plpgsql volatile security definer set search_path=''
as $expire$
begin
  perform set_config('joyheart.v2_rpc_write','on',true);
  update public.call_sessions s
     set status='missed',updated_at=now(),ended_at=now()
   where s.id=p_session_id
     and s.status='ringing'
     and s.created_at < now()-interval '30 seconds';
  return found;
end;
$expire$;
alter function private.joyheart_server_expire_call_session(uuid) owner to postgres;

revoke all on function private.joyheart_server_create_call_session(uuid,uuid,text),
  private.joyheart_server_transition_call_session(uuid,uuid,text),
  private.joyheart_server_expire_call_session(uuid)
  from public,anon,authenticated,service_role;
grant execute on function private.joyheart_server_create_call_session(uuid,uuid,text),
  private.joyheart_server_transition_call_session(uuid,uuid,text),
  private.joyheart_server_expire_call_session(uuid)
  to service_role;

-- Public wrappers preserve the named JSON parameters used by server routes.
create or replace function public.joyheart_server_create_call_session(
  p_conversation_id uuid,p_actor_id uuid,p_call_type text
) returns table(id uuid,conversation_id uuid,caller_id uuid,callee_id uuid,call_type text,status text)
language sql security invoker set search_path=''
as $create$ select * from private.joyheart_server_create_call_session($1,$2,$3); $create$;

create or replace function public.joyheart_server_transition_call_session(
  p_session_id uuid,p_actor_id uuid,p_status text
) returns table(id uuid,conversation_id uuid,caller_id uuid,callee_id uuid,call_type text,status text)
language sql security invoker set search_path=''
as $transition$ select * from private.joyheart_server_transition_call_session($1,$2,$3); $transition$;

create or replace function public.joyheart_server_expire_call_session(
  p_session_id uuid
) returns boolean
language sql security invoker set search_path=''
as $expire$ select private.joyheart_server_expire_call_session($1); $expire$;

revoke all on function public.joyheart_server_create_call_session(uuid,uuid,text),
  public.joyheart_server_transition_call_session(uuid,uuid,text),
  public.joyheart_server_expire_call_session(uuid)
  from public,anon,authenticated,service_role;
grant execute on function public.joyheart_server_create_call_session(uuid,uuid,text),
  public.joyheart_server_transition_call_session(uuid,uuid,text),
  public.joyheart_server_expire_call_session(uuid)
  to service_role;

notify pgrst,'reload schema';
commit;
