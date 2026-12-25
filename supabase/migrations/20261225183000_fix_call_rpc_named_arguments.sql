-- Restore named PostgREST arguments for call creation and discovery.
-- The Worker sends named JSON arguments; positional-only wrappers cause PGRST202.
begin;

drop function if exists public.joyheart_server_create_call_session(uuid, uuid, text);
create function public.joyheart_server_create_call_session(
  p_conversation_id uuid,
  p_actor_id uuid,
  p_call_type text
)
returns table (
  id uuid, conversation_id uuid, caller_id uuid, callee_id uuid,
  call_type text, status text
)
language sql
security invoker
set search_path = ''
as $function$
  select * from private.joyheart_server_create_call_session(
    p_conversation_id, p_actor_id, p_call_type
  );
$function$;
revoke all on function public.joyheart_server_create_call_session(uuid, uuid, text)
  from public, anon, authenticated;
grant execute on function public.joyheart_server_create_call_session(uuid, uuid, text)
  to service_role;

drop function if exists public.joyheart_server_discover_call_session(uuid, uuid);
create function public.joyheart_server_discover_call_session(
  p_conversation_id uuid,
  p_actor_id uuid
)
returns table (
  id uuid, conversation_id uuid, caller_id uuid, callee_id uuid,
  call_type text, status text, created_at timestamptz, updated_at timestamptz
)
language sql
security invoker
set search_path = ''
as $function$
  select * from private.joyheart_server_discover_call_session(
    p_conversation_id, p_actor_id
  );
$function$;
revoke all on function public.joyheart_server_discover_call_session(uuid, uuid)
  from public, anon, authenticated;
grant execute on function public.joyheart_server_discover_call_session(uuid, uuid)
  to service_role;

notify pgrst, 'reload schema';
commit;
