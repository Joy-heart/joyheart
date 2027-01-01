-- The push dispatcher validates call invitations using the Supabase service role.
-- Keep participant RLS unchanged; grant only the read privilege required by
-- the server-side verification query in joyheart-send-push.
GRANT SELECT ON TABLE public.call_sessions TO service_role;
