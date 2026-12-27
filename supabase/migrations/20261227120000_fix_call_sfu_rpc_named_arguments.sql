-- Align every public call lifecycle / Cloudflare SFU RPC argument name
-- with the named JSON arguments sent by the Next.js server routes.
-- Private SECURITY DEFINER implementations remain the sole state-changing path.
-- Public wrappers remain service_role-only; no table policies or direct writes change.
begin;

-- Lifecycle RPCs used by call creation, answer/decline/end, discovery and ICE authorization.
drop function if exists public.joyheart_server_transition_call_session(uuid,uuid,text);
create function public.joyheart_server_transition_call_session(
  p_session_id uuid, p_actor_id uuid, p_status text
) returns table(id uuid, conversation_id uuid, caller_id uuid, callee_id uuid, call_type text, status text)
language sql security invoker set search_path = ''
as $fn$ select * from private.joyheart_server_transition_call_session(p_session_id,p_actor_id,p_status); $fn$;

drop function if exists public.joyheart_server_authorize_call_session(uuid,uuid);
create function public.joyheart_server_authorize_call_session(
  p_session_id uuid, p_actor_id uuid
) returns table(id uuid, conversation_id uuid, caller_id uuid, callee_id uuid, call_type text, status text)
language sql security invoker set search_path = ''
as $fn$ select * from private.joyheart_server_authorize_call_session(p_session_id,p_actor_id); $fn$;

drop function if exists public.joyheart_server_heartbeat_call_session(uuid,uuid);
drop function if exists public.joyheart_server_expire_call_session(uuid);
create function public.joyheart_server_heartbeat_call_session(
  p_session_id uuid, p_actor_id uuid
) returns boolean
language sql security invoker set search_path = ''
as $fn$ select private.joyheart_server_heartbeat_call_session(p_session_id,p_actor_id); $fn$;

drop function if exists public.joyheart_server_expire_call_session(uuid);
create function public.joyheart_server_expire_call_session(
  p_session_id uuid
) returns boolean
language sql security invoker set search_path = ''
as $fn$ select private.joyheart_server_expire_call_session(p_session_id); $fn$;

-- Participant-owned Cloudflare SFU session lookup and reservation.
drop function if exists public.joyheart_server_register_sfu_session(uuid,uuid,text);
create function public.joyheart_server_register_sfu_session(
  p_call_session_id uuid, p_actor_id uuid, p_provider_session_id text
) returns table(own_provider_session_id text, peer_provider_session_id text)
language sql security invoker set search_path = ''
as $fn$ select * from private.joyheart_server_register_sfu_session(p_call_session_id,p_actor_id,p_provider_session_id); $fn$;

drop function if exists public.joyheart_server_get_own_sfu_session(uuid,uuid);
create function public.joyheart_server_get_own_sfu_session(
  p_call_session_id uuid, p_actor_id uuid
) returns table(own_provider_session_id text)
language sql security invoker set search_path = ''
as $fn$ select * from private.joyheart_server_get_own_sfu_session(p_call_session_id,p_actor_id); $fn$;

drop function if exists public.joyheart_server_get_sfu_peer_session(uuid,uuid);
create function public.joyheart_server_get_sfu_peer_session(
  p_call_session_id uuid, p_actor_id uuid
) returns table(peer_provider_session_id text)
language sql security invoker set search_path = ''
as $fn$ select * from private.joyheart_server_get_sfu_peer_session(p_call_session_id,p_actor_id); $fn$;

drop function if exists public.joyheart_server_claim_sfu_session(uuid,uuid);
create function public.joyheart_server_claim_sfu_session(
  p_call_session_id uuid, p_actor_id uuid
) returns table(claim_state text, claim_token uuid, own_provider_session_id text)
language sql security invoker set search_path = ''
as $fn$ select * from private.joyheart_server_claim_sfu_session(p_call_session_id,p_actor_id); $fn$;

drop function if exists public.joyheart_server_finalize_sfu_session(uuid,uuid,uuid,text);
create function public.joyheart_server_finalize_sfu_session(
  p_call_session_id uuid, p_actor_id uuid, p_claim_token uuid, p_provider_session_id text
) returns table(own_provider_session_id text)
language sql security invoker set search_path = ''
as $fn$ select * from private.joyheart_server_finalize_sfu_session(p_call_session_id,p_actor_id,p_claim_token,p_provider_session_id); $fn$;

drop function if exists public.joyheart_server_release_sfu_session_claim(uuid,uuid,uuid);
create function public.joyheart_server_release_sfu_session_claim(
  p_call_session_id uuid, p_actor_id uuid, p_claim_token uuid
) returns boolean
language sql security invoker set search_path = ''
as $fn$ select private.joyheart_server_release_sfu_session_claim(p_call_session_id,p_actor_id,p_claim_token); $fn$;

-- Per-participant Cloudflare mutation lease RPCs.
drop function if exists public.joyheart_server_claim_sfu_mutation(uuid,uuid,uuid);
create function public.joyheart_server_claim_sfu_mutation(
  p_call_session_id uuid, p_actor_id uuid, p_existing_token uuid default null
) returns table(claimed boolean, mutation_token uuid)
language sql security invoker set search_path = ''
as $fn$ select * from private.joyheart_server_claim_sfu_mutation(p_call_session_id,p_actor_id,p_existing_token); $fn$;

drop function if exists public.joyheart_server_release_sfu_mutation(uuid,uuid,uuid);
create function public.joyheart_server_release_sfu_mutation(
  p_call_session_id uuid, p_actor_id uuid, p_mutation_token uuid
) returns boolean
language sql security invoker set search_path = ''
as $fn$ select private.joyheart_server_release_sfu_mutation(p_call_session_id,p_actor_id,p_mutation_token); $fn$;

-- Keep the public surface closed to browser roles.
revoke all on function public.joyheart_server_transition_call_session(uuid,uuid,text),
  public.joyheart_server_authorize_call_session(uuid,uuid),
  public.joyheart_server_heartbeat_call_session(uuid,uuid),
  public.joyheart_server_expire_call_session(uuid),
  public.joyheart_server_register_sfu_session(uuid,uuid,text),
  public.joyheart_server_get_own_sfu_session(uuid,uuid),
  public.joyheart_server_get_sfu_peer_session(uuid,uuid),
  public.joyheart_server_claim_sfu_session(uuid,uuid),
  public.joyheart_server_finalize_sfu_session(uuid,uuid,uuid,text),
  public.joyheart_server_release_sfu_session_claim(uuid,uuid,uuid),
  public.joyheart_server_claim_sfu_mutation(uuid,uuid,uuid),
  public.joyheart_server_release_sfu_mutation(uuid,uuid,uuid)
  from public, anon, authenticated;
grant execute on function public.joyheart_server_transition_call_session(uuid,uuid,text),
  public.joyheart_server_authorize_call_session(uuid,uuid),
  public.joyheart_server_heartbeat_call_session(uuid,uuid),
  public.joyheart_server_expire_call_session(uuid),
  public.joyheart_server_register_sfu_session(uuid,uuid,text),
  public.joyheart_server_get_own_sfu_session(uuid,uuid),
  public.joyheart_server_get_sfu_peer_session(uuid,uuid),
  public.joyheart_server_claim_sfu_session(uuid,uuid),
  public.joyheart_server_finalize_sfu_session(uuid,uuid,uuid,text),
  public.joyheart_server_release_sfu_session_claim(uuid,uuid,uuid),
  public.joyheart_server_claim_sfu_mutation(uuid,uuid,uuid),
  public.joyheart_server_release_sfu_mutation(uuid,uuid,uuid)
  to service_role;

notify pgrst, 'reload schema';
commit;
