-- Correct the public PostgREST wrapper argument names used by the SFU peer snapshot route.
-- The private function already has named parameters; the public wrapper was declared
-- with unnamed UUID arguments, so PostgREST could not match the named JSON payload.
begin;

-- PostgreSQL cannot rename existing input parameters with CREATE OR REPLACE.
-- Drop only the public wrapper (no tables or private implementation), then recreate it.
drop function public.joyheart_server_get_sfu_peer_session_snapshot(uuid,uuid);

create function public.joyheart_server_get_sfu_peer_session_snapshot(
  p_call_session_id uuid,
  p_actor_id uuid
) returns table(
  peer_provider_session_id text,
  peer_session_updated_at timestamptz
)
language sql
security invoker
set search_path=''
as $peer_snapshot$
  select *
  from private.joyheart_server_get_sfu_peer_session_snapshot(
    p_call_session_id,
    p_actor_id
  );
$peer_snapshot$;

alter function public.joyheart_server_get_sfu_peer_session_snapshot(uuid,uuid) owner to postgres;

revoke all on function public.joyheart_server_get_sfu_peer_session_snapshot(uuid,uuid)
  from public,anon,authenticated,service_role;
grant execute on function public.joyheart_server_get_sfu_peer_session_snapshot(uuid,uuid)
  to service_role;

notify pgrst,'reload schema';
commit;
