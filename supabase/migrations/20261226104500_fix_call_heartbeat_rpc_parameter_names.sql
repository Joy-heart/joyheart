-- Keep the public heartbeat RPC parameter names aligned with the named
-- arguments sent by app/api/calls/[sessionId]/heartbeat/route.ts.
-- The private implementation and its participant/active-call checks remain unchanged.

create or replace function public.joyheart_server_heartbeat_call_session(
  p_session_id uuid,
  p_actor_id uuid
)
returns boolean
language sql
set search_path to ''
as $function$
  select private.joyheart_server_heartbeat_call_session(
    p_session_id,
    p_actor_id
  );
$function$;
