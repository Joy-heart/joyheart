-- Restore the named argument expected by the incoming-call server client.
-- The public wrapper remains service_role-only; authorization stays in the
-- private SECURITY DEFINER implementation.
begin;

drop function if exists public.joyheart_server_discover_incoming_call(uuid);

create function public.joyheart_server_discover_incoming_call(p_actor_id uuid)
returns table (
  id uuid,
  conversation_id uuid,
  caller_id uuid,
  callee_id uuid,
  call_type text,
  status text,
  created_at timestamptz,
  updated_at timestamptz,
  caller_name text
)
language sql
set search_path = ''
as $function$
  select *
  from private.joyheart_server_discover_incoming_call(p_actor_id);
$function$;

revoke all on function public.joyheart_server_discover_incoming_call(uuid)
  from public, anon, authenticated;
grant execute on function public.joyheart_server_discover_incoming_call(uuid)
  to service_role;

notify pgrst, 'reload schema';

commit;
