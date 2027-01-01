-- This function is an internal event-trigger handler, not an application RPC.
-- Keep the event trigger itself enabled; remove API-role execution paths.
REVOKE EXECUTE ON FUNCTION public.rls_auto_enable()
  FROM PUBLIC, anon, authenticated, service_role;