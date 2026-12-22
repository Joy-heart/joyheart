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

commit;
