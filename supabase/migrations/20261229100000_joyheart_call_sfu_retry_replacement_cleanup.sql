-- Recover a participant's SFU connection after the previous browser PeerConnection is closed.
-- Replacement is fenced by the exact provider session ID observed by that participant.
-- No browser table grants or additional call-state workflow are introduced.
begin;

alter table public.call_sfu_session_reservations
  add column if not exists previous_provider_session_id text;

create or replace function private.joyheart_server_claim_sfu_session(
  p_call_session_id uuid,
  p_actor_id uuid,
  p_replace_existing boolean default false,
  p_expected_provider_session_id text default null
) returns table(claim_state text, claim_token uuid, own_provider_session_id text)
language plpgsql volatile security definer set search_path=''
as $claim$
declare
  v_call public.call_sessions%rowtype;
  v_existing text;
  v_token uuid;
begin
  if p_actor_id is null then raise exception 'Call unavailable' using errcode='42501'; end if;
  if p_replace_existing and (p_expected_provider_session_id is null
      or length(p_expected_provider_session_id) not between 1 and 256) then
    raise exception 'Call unavailable' using errcode='42501';
  end if;
  if not p_replace_existing and p_expected_provider_session_id is not null then
    raise exception 'Call unavailable' using errcode='42501';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(p_call_session_id::text || ':' || p_actor_id::text,90210)
  );
  select * into v_call from public.call_sessions where id=p_call_session_id;
  if not found or v_call.status <> 'active'
     or p_actor_id not in (v_call.caller_id,v_call.callee_id) then
    raise exception 'Call unavailable' using errcode='42501';
  end if;
  perform 1 from private.joyheart_server_voice_pair(v_call.conversation_id,p_actor_id);

  select s.provider_session_id into v_existing
    from public.call_sfu_participant_sessions s
    where s.call_session_id=p_call_session_id and s.user_id=p_actor_id
    for update;

  if v_existing is not null and not p_replace_existing then
    return query select 'ready'::text,null::uuid,v_existing;
    return;
  end if;
  if p_replace_existing and (v_existing is null or v_existing <> p_expected_provider_session_id) then
    return query select 'stale_attempt'::text,null::uuid,v_existing;
    return;
  end if;

  v_token := gen_random_uuid();
  insert into public.call_sfu_session_reservations(
    call_session_id,user_id,reservation_token,lease_expires_at,previous_provider_session_id
  ) values(
    p_call_session_id,p_actor_id,v_token,now()+interval '2 minutes',
    case when p_replace_existing then v_existing else null end
  )
  on conflict(call_session_id,user_id) do update
    set reservation_token=excluded.reservation_token,
        lease_expires_at=excluded.lease_expires_at,
        previous_provider_session_id=excluded.previous_provider_session_id
    where public.call_sfu_session_reservations.lease_expires_at < now()
  returning reservation_token into v_token;

  if v_token is not null then
    return query select 'claimed'::text,v_token,v_existing;
  else
    return query select 'waiting'::text,null::uuid,v_existing;
  end if;
end;
$claim$;
alter function private.joyheart_server_claim_sfu_session(uuid,uuid,boolean,text) owner to postgres;

create or replace function private.joyheart_server_finalize_sfu_session(
  p_call_session_id uuid,
  p_actor_id uuid,
  p_claim_token uuid,
  p_provider_session_id text,
  p_expected_provider_session_id text default null
) returns table(own_provider_session_id text)
language plpgsql volatile security definer set search_path=''
as $finalize$
declare
  v_token uuid;
  v_previous text;
  v_registered record;
  v_count integer;
begin
  if p_actor_id is null or p_claim_token is null or p_provider_session_id is null
     or length(p_provider_session_id) not between 1 and 256 then
    raise exception 'Call unavailable' using errcode='42501';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(p_call_session_id::text || ':' || p_actor_id::text,90210)
  );
  select r.reservation_token,r.previous_provider_session_id
    into v_token,v_previous
    from public.call_sfu_session_reservations r
    where r.call_session_id=p_call_session_id and r.user_id=p_actor_id
      and r.reservation_token=p_claim_token and r.lease_expires_at > now()
    for update;
  if v_token is null then raise exception 'Call reservation expired' using errcode='40001'; end if;

  if v_previous is null then
    if p_expected_provider_session_id is not null then
      raise exception 'Call reservation changed' using errcode='40001';
    end if;
    select * into v_registered from private.joyheart_server_register_sfu_session(
      p_call_session_id,p_actor_id,p_provider_session_id
    );
  else
    if p_expected_provider_session_id is null or p_expected_provider_session_id <> v_previous then
      raise exception 'Call reservation changed' using errcode='40001';
    end if;
    -- Revalidate call, actor, match, and block state through the established
    -- server authorization path before changing the participant locator.
    perform 1 from private.joyheart_server_authorize_call_session(p_call_session_id,p_actor_id);
    update public.call_sfu_participant_sessions
      set provider_session_id=p_provider_session_id,updated_at=now()
      where call_session_id=p_call_session_id and user_id=p_actor_id
        and provider_session_id=v_previous;
    get diagnostics v_count=row_count;
    if v_count <> 1 then raise exception 'Call media attempt changed' using errcode='40001'; end if;
  end if;

  delete from public.call_sfu_session_reservations
    where call_session_id=p_call_session_id and user_id=p_actor_id
      and reservation_token=p_claim_token;
  return query select p_provider_session_id;
end;
$finalize$;
alter function private.joyheart_server_finalize_sfu_session(uuid,uuid,uuid,text,text) owner to postgres;

-- Keep the existing two-argument public claim wrapper intact for older server callers.
create function public.joyheart_server_claim_sfu_session(
  p_call_session_id uuid,p_actor_id uuid,p_replace_existing boolean,p_expected_provider_session_id text
) returns table(claim_state text,claim_token uuid,own_provider_session_id text)
language sql security invoker set search_path=''
as $claim$ select * from private.joyheart_server_claim_sfu_session($1,$2,$3,$4); $claim$;

-- The five-argument finalizer is the only route that can replace a stored locator.
create function public.joyheart_server_finalize_sfu_session(
  p_call_session_id uuid,p_actor_id uuid,p_claim_token uuid,
  p_provider_session_id text,p_expected_provider_session_id text
) returns table(own_provider_session_id text)
language sql security invoker set search_path=''
as $finalize$ select * from private.joyheart_server_finalize_sfu_session($1,$2,$3,$4,$5); $finalize$;

revoke all on function private.joyheart_server_claim_sfu_session(uuid,uuid,boolean,text),
  private.joyheart_server_finalize_sfu_session(uuid,uuid,uuid,text,text)
  from public,anon,authenticated;
grant execute on function private.joyheart_server_claim_sfu_session(uuid,uuid,boolean,text),
  private.joyheart_server_finalize_sfu_session(uuid,uuid,uuid,text,text) to service_role;

revoke all on function public.joyheart_server_claim_sfu_session(uuid,uuid,boolean,text),
  public.joyheart_server_finalize_sfu_session(uuid,uuid,uuid,text,text)
  from public,anon,authenticated;
grant execute on function public.joyheart_server_claim_sfu_session(uuid,uuid,boolean,text),
  public.joyheart_server_finalize_sfu_session(uuid,uuid,uuid,text,text) to service_role;

-- Terminal call cleanup is server-side only. The parent call row remains the
-- source of truth; its status transition triggers deletion of subordinate SFU state.
create or replace function private.joyheart_cleanup_terminal_call_sfu_state()
returns trigger
language plpgsql security definer set search_path=''
as $cleanup$
begin
  if old.status is distinct from new.status
     and new.status in ('ended','missed','rejected') then
    perform set_config('joyheart.v2_rpc_write','on',true);
    delete from public.call_sfu_session_reservations where call_session_id=new.id;
    delete from public.call_sfu_mutation_locks where call_session_id=new.id;
    delete from public.call_sfu_participant_sessions where call_session_id=new.id;
  end if;
  return new;
end;
$cleanup$;
alter function private.joyheart_cleanup_terminal_call_sfu_state() owner to postgres;

drop trigger if exists joyheart_cleanup_terminal_call_sfu_state on public.call_sessions;
create trigger joyheart_cleanup_terminal_call_sfu_state
after update of status on public.call_sessions
for each row execute function private.joyheart_cleanup_terminal_call_sfu_state();

revoke all on function private.joyheart_cleanup_terminal_call_sfu_state()
  from public,anon,authenticated,service_role;


-- Expose only a change marker for the peer's SFU locator. Browsers never receive
-- provider session IDs; they use this version to detect replacement and renegotiate.
create function private.joyheart_server_get_sfu_peer_session_version(
  p_call_session_id uuid,p_actor_id uuid
) returns table(peer_session_updated_at timestamptz)
language plpgsql volatile security definer set search_path=''
as $peer_version$
declare v_call public.call_sessions%rowtype; v_peer uuid; v_pair record;
begin
  if p_actor_id is null then raise exception 'Call unavailable' using errcode='42501'; end if;
  select * into v_call from public.call_sessions where id=p_call_session_id;
  if not found or v_call.status <> 'active'
     or p_actor_id not in (v_call.caller_id,v_call.callee_id) then
    raise exception 'Call unavailable' using errcode='42501';
  end if;
  select * into v_pair
    from private.joyheart_server_voice_pair(v_call.conversation_id,p_actor_id);
  v_peer := case when p_actor_id=v_call.caller_id then v_call.callee_id else v_call.caller_id end;
  return query
    select s.updated_at
      from public.call_sfu_participant_sessions s
     where s.call_session_id=p_call_session_id and s.user_id=v_peer;
end;
$peer_version$;
alter function private.joyheart_server_get_sfu_peer_session_version(uuid,uuid) owner to postgres;

create function public.joyheart_server_get_sfu_peer_session_version(uuid,uuid)
returns table(peer_session_updated_at timestamptz)
language sql security invoker set search_path=''
as $peer_version$ select * from private.joyheart_server_get_sfu_peer_session_version($1,$2); $peer_version$;

revoke all on function private.joyheart_server_get_sfu_peer_session_version(uuid,uuid)
  from public,anon,authenticated,service_role;
grant execute on function private.joyheart_server_get_sfu_peer_session_version(uuid,uuid)
  to service_role;
revoke all on function public.joyheart_server_get_sfu_peer_session_version(uuid,uuid)
  from public,anon,authenticated,service_role;
grant execute on function public.joyheart_server_get_sfu_peer_session_version(uuid,uuid)
  to service_role;


-- Read the peer's provider locator and replacement version in one database
-- snapshot. Separate RPCs could observe different replacements during a race.
create function private.joyheart_server_get_sfu_peer_session_snapshot(
  p_call_session_id uuid,p_actor_id uuid
) returns table(peer_provider_session_id text,peer_session_updated_at timestamptz)
language plpgsql volatile security definer set search_path=''
as $peer_snapshot$
declare v_call public.call_sessions%rowtype; v_peer uuid; v_pair record;
begin
  if p_actor_id is null then raise exception 'Call unavailable' using errcode='42501'; end if;
  select * into v_call from public.call_sessions where id=p_call_session_id;
  if not found or v_call.status <> 'active'
     or p_actor_id not in (v_call.caller_id,v_call.callee_id) then
    raise exception 'Call unavailable' using errcode='42501';
  end if;
  select * into v_pair
    from private.joyheart_server_voice_pair(v_call.conversation_id,p_actor_id);
  v_peer := case when p_actor_id=v_call.caller_id then v_call.callee_id else v_call.caller_id end;
  return query
    select s.provider_session_id,s.updated_at
      from public.call_sfu_participant_sessions s
     where s.call_session_id=p_call_session_id and s.user_id=v_peer;
end;
$peer_snapshot$;
alter function private.joyheart_server_get_sfu_peer_session_snapshot(uuid,uuid) owner to postgres;

create function public.joyheart_server_get_sfu_peer_session_snapshot(uuid,uuid)
returns table(peer_provider_session_id text,peer_session_updated_at timestamptz)
language sql security invoker set search_path=''
as $peer_snapshot$ select * from private.joyheart_server_get_sfu_peer_session_snapshot($1,$2); $peer_snapshot$;

revoke all on function private.joyheart_server_get_sfu_peer_session_snapshot(uuid,uuid)
  from public,anon,authenticated,service_role;
grant execute on function private.joyheart_server_get_sfu_peer_session_snapshot(uuid,uuid)
  to service_role;
revoke all on function public.joyheart_server_get_sfu_peer_session_snapshot(uuid,uuid)
  from public,anon,authenticated,service_role;
grant execute on function public.joyheart_server_get_sfu_peer_session_snapshot(uuid,uuid)
  to service_role;

notify pgrst,'reload schema';
commit;
