-- Store one Cloudflare SFU session locator per participant and call.
-- The values are server-managed and never treated as authorization tokens.
begin;

create table if not exists public.call_sfu_participant_sessions (
  call_session_id uuid not null references public.call_sessions(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  provider_session_id text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (call_session_id, user_id),
  constraint call_sfu_provider_session_nonempty check (length(provider_session_id) between 1 and 256),
  constraint call_sfu_provider_session_unique unique (provider_session_id)
);
alter table public.call_sfu_participant_sessions enable row level security;
alter table public.call_sfu_participant_sessions force row level security;
revoke all on public.call_sfu_participant_sessions from public, anon, authenticated, service_role;

drop function if exists public.joyheart_server_register_sfu_session(uuid,uuid,text);
drop function if exists private.joyheart_server_register_sfu_session(uuid,uuid,text);

create function private.joyheart_server_register_sfu_session(
  p_call_session_id uuid, p_actor_id uuid, p_provider_session_id text
) returns table(own_provider_session_id text, peer_provider_session_id text)
language plpgsql volatile security definer set search_path = ''
as $sfu$
declare v_call public.call_sessions%rowtype; v_pair record; v_peer uuid;
begin
  if p_actor_id is null or p_provider_session_id is null
     or length(p_provider_session_id) not between 1 and 256 then
    raise exception 'Call unavailable' using errcode = '42501';
  end if;
  select * into v_call from public.call_sessions where id=p_call_session_id;
  if not found or v_call.status <> 'active'
     or p_actor_id not in (v_call.caller_id,v_call.callee_id) then
    raise exception 'Call unavailable' using errcode = '42501';
  end if;
  select * into v_pair
    from private.joyheart_server_voice_pair(v_call.conversation_id,p_actor_id);
  perform 1 from public.call_sessions where id=p_call_session_id and status='active' for update;
  if not found then raise exception 'Call unavailable' using errcode = '42501'; end if;
  v_peer := case when p_actor_id=v_call.caller_id then v_call.callee_id else v_call.caller_id end;
  perform set_config('joyheart.v2_rpc_write','on',true);
  insert into public.call_sfu_participant_sessions(call_session_id,user_id,provider_session_id)
    values(p_call_session_id,p_actor_id,p_provider_session_id)
  on conflict(call_session_id,user_id) do nothing;
  return query
    select own.provider_session_id, peer.provider_session_id
    from public.call_sfu_participant_sessions own
    left join public.call_sfu_participant_sessions peer
      on peer.call_session_id=own.call_session_id and peer.user_id=v_peer
    where own.call_session_id=p_call_session_id and own.user_id=p_actor_id;
end;
$sfu$;
alter function private.joyheart_server_register_sfu_session(uuid,uuid,text) owner to postgres;

create function private.joyheart_server_get_own_sfu_session(
  p_call_session_id uuid, p_actor_id uuid
) returns table(own_provider_session_id text)
language plpgsql volatile security definer set search_path = ''
as $sfu$
declare v_call public.call_sessions%rowtype; v_pair record;
begin
  if p_actor_id is null then raise exception 'Call unavailable' using errcode = '42501'; end if;
  select * into v_call from public.call_sessions where id=p_call_session_id;
  if not found or v_call.status <> 'active'
     or p_actor_id not in (v_call.caller_id,v_call.callee_id) then
    raise exception 'Call unavailable' using errcode = '42501';
  end if;
  select * into v_pair
    from private.joyheart_server_voice_pair(v_call.conversation_id,p_actor_id);
  return query select s.provider_session_id
    from public.call_sfu_participant_sessions s
    where s.call_session_id=p_call_session_id and s.user_id=p_actor_id;
end;
$sfu$;
alter function private.joyheart_server_get_own_sfu_session(uuid,uuid) owner to postgres;

create or replace function private.joyheart_server_get_sfu_peer_session(
  p_call_session_id uuid, p_actor_id uuid
) returns table(peer_provider_session_id text)
language plpgsql volatile security definer set search_path = ''
as $sfu$
declare v_call public.call_sessions%rowtype; v_pair record; v_peer uuid;
begin
  if p_actor_id is null then raise exception 'Call unavailable' using errcode = '42501'; end if;
  select * into v_call from public.call_sessions where id=p_call_session_id;
  if not found or v_call.status <> 'active'
     or p_actor_id not in (v_call.caller_id,v_call.callee_id) then
    raise exception 'Call unavailable' using errcode = '42501';
  end if;
  select * into v_pair
    from private.joyheart_server_voice_pair(v_call.conversation_id,p_actor_id);
  v_peer := case when p_actor_id=v_call.caller_id then v_call.callee_id else v_call.caller_id end;
  return query select s.provider_session_id
    from public.call_sfu_participant_sessions s
    where s.call_session_id=p_call_session_id and s.user_id=v_peer;
end;
$sfu$;
alter function private.joyheart_server_get_sfu_peer_session(uuid,uuid) owner to postgres;

revoke all on function private.joyheart_server_register_sfu_session(uuid,uuid,text),
  private.joyheart_server_get_sfu_peer_session(uuid,uuid),
  private.joyheart_server_get_own_sfu_session(uuid,uuid)
  from public,anon,authenticated;
grant execute on function private.joyheart_server_register_sfu_session(uuid,uuid,text),
  private.joyheart_server_get_sfu_peer_session(uuid,uuid),
  private.joyheart_server_get_own_sfu_session(uuid,uuid) to service_role;

create or replace function public.joyheart_server_get_own_sfu_session(uuid,uuid)
returns table(own_provider_session_id text)
language sql security invoker set search_path=''
as $sfu$ select * from private.joyheart_server_get_own_sfu_session($1,$2); $sfu$;
revoke all on function public.joyheart_server_get_own_sfu_session(uuid,uuid)
  from public,anon,authenticated;
grant execute on function public.joyheart_server_get_own_sfu_session(uuid,uuid) to service_role;

create function public.joyheart_server_register_sfu_session(uuid,uuid,text)
returns table(own_provider_session_id text, peer_provider_session_id text)
language sql security invoker set search_path=''
as $sfu$ select * from private.joyheart_server_register_sfu_session($1,$2,$3); $sfu$;
create or replace function public.joyheart_server_get_sfu_peer_session(uuid,uuid)
returns table(peer_provider_session_id text)
language sql security invoker set search_path=''
as $sfu$ select * from private.joyheart_server_get_sfu_peer_session($1,$2); $sfu$;
revoke all on function public.joyheart_server_register_sfu_session(uuid,uuid,text),
  public.joyheart_server_get_sfu_peer_session(uuid,uuid)
  from public,anon,authenticated;
grant execute on function public.joyheart_server_register_sfu_session(uuid,uuid,text),
  public.joyheart_server_get_sfu_peer_session(uuid,uuid) to service_role;



-- Reserve participant session creation before allocating a provider session. This
-- prevents concurrent tabs from creating competing Cloudflare sessions.
create table if not exists public.call_sfu_session_reservations (
  call_session_id uuid not null references public.call_sessions(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  reservation_token uuid not null,
  lease_expires_at timestamptz not null,
  created_at timestamptz not null default now(),
  primary key (call_session_id,user_id)
);
alter table public.call_sfu_session_reservations enable row level security;
alter table public.call_sfu_session_reservations force row level security;
revoke all on public.call_sfu_session_reservations from public,anon,authenticated,service_role;

create function private.joyheart_server_claim_sfu_session(
  p_call_session_id uuid, p_actor_id uuid
) returns table(claim_state text, claim_token uuid, own_provider_session_id text)
language plpgsql volatile security definer set search_path=''
as $claim$
declare v_call public.call_sessions%rowtype; v_token uuid; v_new_token uuid := gen_random_uuid(); v_existing text;
begin
  if p_actor_id is null then raise exception 'Call unavailable' using errcode='42501'; end if;
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(p_call_session_id::text || ':' || p_actor_id::text, 90210)
  );
  select * into v_call from public.call_sessions where id=p_call_session_id;
  if not found or v_call.status <> 'active'
     or p_actor_id not in (v_call.caller_id,v_call.callee_id) then
    raise exception 'Call unavailable' using errcode='42501';
  end if;
  perform 1 from private.joyheart_server_voice_pair(v_call.conversation_id,p_actor_id);
  select s.provider_session_id into v_existing
    from public.call_sfu_participant_sessions s
    where s.call_session_id=p_call_session_id and s.user_id=p_actor_id;
  if v_existing is not null then
    return query select 'ready'::text, null::uuid, v_existing;
    return;
  end if;
  v_token := gen_random_uuid();
  insert into public.call_sfu_session_reservations(call_session_id,user_id,reservation_token,lease_expires_at)
    values(p_call_session_id,p_actor_id,v_new_token,now()+interval '2 minutes')
  on conflict(call_session_id,user_id) do update
    set reservation_token=excluded.reservation_token,
        lease_expires_at=excluded.lease_expires_at
    where public.call_sfu_session_reservations.lease_expires_at < now()
  returning reservation_token into v_token;
  if v_token is not null then
    return query select 'claimed'::text,v_token,null::text;
  else
    return query select 'waiting'::text,null::uuid,null::text;
  end if;
end;
$claim$;
alter function private.joyheart_server_claim_sfu_session(uuid,uuid) owner to postgres;

create function private.joyheart_server_finalize_sfu_session(
  p_call_session_id uuid,p_actor_id uuid,p_claim_token uuid,p_provider_session_id text
) returns table(own_provider_session_id text)
language plpgsql volatile security definer set search_path=''
as $finalize$
declare v_token uuid; v_registered record;
begin
  if p_claim_token is null or p_provider_session_id is null
     or length(p_provider_session_id) not between 1 and 256 then
    raise exception 'Call unavailable' using errcode='42501';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(p_call_session_id::text || ':' || p_actor_id::text, 90210)
  );
  select r.reservation_token into v_token
    from public.call_sfu_session_reservations r
    where r.call_session_id=p_call_session_id and r.user_id=p_actor_id
      and r.reservation_token=p_claim_token and r.lease_expires_at > now()
    for update;
  if v_token is null then raise exception 'Call reservation expired' using errcode='40001'; end if;
  select * into v_registered from private.joyheart_server_register_sfu_session(
    p_call_session_id,p_actor_id,p_provider_session_id
  );
  delete from public.call_sfu_session_reservations
    where call_session_id=p_call_session_id and user_id=p_actor_id
      and reservation_token=p_claim_token;
  return query select v_registered.own_provider_session_id;
end;
$finalize$;
alter function private.joyheart_server_finalize_sfu_session(uuid,uuid,uuid,text) owner to postgres;

create function private.joyheart_server_release_sfu_session_claim(
  p_call_session_id uuid,p_actor_id uuid,p_claim_token uuid
) returns boolean
language plpgsql volatile security definer set search_path=''
as $release$
declare v_count integer; v_call public.call_sessions%rowtype; v_pair record;
begin
  if p_actor_id is null or p_claim_token is null then return false; end if;
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(p_call_session_id::text || ':' || p_actor_id::text, 90210)
  );
  select * into v_call from public.call_sessions where id=p_call_session_id;
  if not found or v_call.status <> 'active'
     or p_actor_id not in (v_call.caller_id,v_call.callee_id) then
    return false;
  end if;
  select * into v_pair
    from private.joyheart_server_voice_pair(v_call.conversation_id,p_actor_id);
  delete from public.call_sfu_session_reservations
    where call_session_id=p_call_session_id and user_id=p_actor_id
      and reservation_token=p_claim_token;
  get diagnostics v_count = row_count;
  return v_count=1;
end;
$release$;
alter function private.joyheart_server_release_sfu_session_claim(uuid,uuid,uuid) owner to postgres;

create function public.joyheart_server_release_sfu_session_claim(uuid,uuid,uuid)
returns boolean
language sql security invoker set search_path=''
as $release$ select private.joyheart_server_release_sfu_session_claim($1,$2,$3); $release$;
revoke all on function private.joyheart_server_release_sfu_session_claim(uuid,uuid,uuid)
  from public,anon,authenticated;
grant execute on function private.joyheart_server_release_sfu_session_claim(uuid,uuid,uuid) to service_role;

revoke all on function private.joyheart_server_claim_sfu_session(uuid,uuid),
  private.joyheart_server_finalize_sfu_session(uuid,uuid,uuid,text),
  private.joyheart_server_release_sfu_session_claim(uuid,uuid,uuid)
  from public,anon,authenticated;
grant execute on function private.joyheart_server_claim_sfu_session(uuid,uuid),
  private.joyheart_server_finalize_sfu_session(uuid,uuid,uuid,text),
  private.joyheart_server_release_sfu_session_claim(uuid,uuid,uuid) to service_role;

create function public.joyheart_server_claim_sfu_session(uuid,uuid)
returns table(claim_state text,claim_token uuid,own_provider_session_id text)
language sql security invoker set search_path=''
as $claim$ select * from private.joyheart_server_claim_sfu_session($1,$2); $claim$;
create function public.joyheart_server_finalize_sfu_session(uuid,uuid,uuid,text)
returns table(own_provider_session_id text)
language sql security invoker set search_path=''
as $finalize$ select * from private.joyheart_server_finalize_sfu_session($1,$2,$3,$4); $finalize$;
revoke all on function public.joyheart_server_claim_sfu_session(uuid,uuid),
  public.joyheart_server_finalize_sfu_session(uuid,uuid,uuid,text)
  from public,anon,authenticated;
grant execute on function public.joyheart_server_claim_sfu_session(uuid,uuid),
  public.joyheart_server_finalize_sfu_session(uuid,uuid,uuid,text) to service_role;

-- Serialize every mutating Cloudflare operation for a participant's shared SFU
-- session across browser tabs and server instances. A lost provider response keeps
-- the lease until expiry because the provider may already have applied the mutation.
create table if not exists public.call_sfu_mutation_locks (
  call_session_id uuid not null references public.call_sessions(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  lock_token uuid not null,
  lease_expires_at timestamptz not null,
  created_at timestamptz not null default now(),
  primary key (call_session_id,user_id)
);
alter table public.call_sfu_mutation_locks enable row level security;
alter table public.call_sfu_mutation_locks force row level security;
revoke all on public.call_sfu_mutation_locks from public,anon,authenticated,service_role;

create function private.joyheart_server_claim_sfu_mutation(
  p_call_session_id uuid,p_actor_id uuid,p_existing_token uuid default null
) returns table(claimed boolean,mutation_token uuid)
language plpgsql volatile security definer set search_path=''
as $mutation$
declare v_call public.call_sessions%rowtype; v_token uuid := gen_random_uuid(); v_claimed uuid;
begin
  if p_actor_id is null then raise exception 'Call unavailable' using errcode='42501'; end if;
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(p_call_session_id::text || ':' || p_actor_id::text,90210)
  );
  select * into v_call from public.call_sessions where id=p_call_session_id;
  if not found or v_call.status <> 'active'
     or p_actor_id not in (v_call.caller_id,v_call.callee_id) then
    raise exception 'Call unavailable' using errcode='42501';
  end if;
  perform 1 from private.joyheart_server_voice_pair(v_call.conversation_id,p_actor_id);
  if p_existing_token is not null then
    update public.call_sfu_mutation_locks
      set lease_expires_at=now()+interval '90 seconds'
      where call_session_id=p_call_session_id and user_id=p_actor_id
        and lock_token=p_existing_token and lease_expires_at > now()
      returning lock_token into v_claimed;
    return query select v_claimed is not null,v_claimed;
    return;
  end if;
  insert into public.call_sfu_mutation_locks(call_session_id,user_id,lock_token,lease_expires_at)
    values(p_call_session_id,p_actor_id,v_token,now()+interval '90 seconds')
  on conflict(call_session_id,user_id) do update
    set lock_token=excluded.lock_token,lease_expires_at=excluded.lease_expires_at
    where public.call_sfu_mutation_locks.lease_expires_at < now()
  returning lock_token into v_claimed;
  return query select v_claimed is not null,v_claimed;
end;
$mutation$;
alter function private.joyheart_server_claim_sfu_mutation(uuid,uuid,uuid) owner to postgres;

create function private.joyheart_server_release_sfu_mutation(
  p_call_session_id uuid,p_actor_id uuid,p_mutation_token uuid
) returns boolean
language plpgsql volatile security definer set search_path=''
as $mutation$
declare v_count integer; v_call public.call_sessions%rowtype; v_pair record;
begin
  if p_actor_id is null or p_mutation_token is null then return false; end if;
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(p_call_session_id::text || ':' || p_actor_id::text,90210)
  );
  select * into v_call from public.call_sessions where id=p_call_session_id;
  if not found or v_call.status <> 'active'
     or p_actor_id not in (v_call.caller_id,v_call.callee_id) then return false; end if;
  select * into v_pair from private.joyheart_server_voice_pair(v_call.conversation_id,p_actor_id);
  delete from public.call_sfu_mutation_locks
    where call_session_id=p_call_session_id and user_id=p_actor_id and lock_token=p_mutation_token;
  get diagnostics v_count=row_count;
  return v_count=1;
end;
$mutation$;
alter function private.joyheart_server_release_sfu_mutation(uuid,uuid,uuid) owner to postgres;

create function public.joyheart_server_claim_sfu_mutation(uuid,uuid,uuid default null)
returns table(claimed boolean,mutation_token uuid)
language sql security invoker set search_path=''
as $mutation$ select * from private.joyheart_server_claim_sfu_mutation($1,$2,$3); $mutation$;
create function public.joyheart_server_release_sfu_mutation(uuid,uuid,uuid)
returns boolean language sql security invoker set search_path=''
as $mutation$ select private.joyheart_server_release_sfu_mutation($1,$2,$3); $mutation$;
revoke all on function private.joyheart_server_claim_sfu_mutation(uuid,uuid,uuid),
  private.joyheart_server_release_sfu_mutation(uuid,uuid,uuid) from public,anon,authenticated;
grant execute on function private.joyheart_server_claim_sfu_mutation(uuid,uuid,uuid),
  private.joyheart_server_release_sfu_mutation(uuid,uuid,uuid) to service_role;
revoke all on function public.joyheart_server_claim_sfu_mutation(uuid,uuid,uuid),
  public.joyheart_server_release_sfu_mutation(uuid,uuid,uuid) from public,anon,authenticated;
grant execute on function public.joyheart_server_claim_sfu_mutation(uuid,uuid,uuid),
  public.joyheart_server_release_sfu_mutation(uuid,uuid,uuid) to service_role;

commit;
