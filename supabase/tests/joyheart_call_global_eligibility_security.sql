-- Database-level assertions for global invitation/acceptance serialization.
do $$
declare
  create_def text;
  transition_def text;
begin
  select pg_get_functiondef('private.joyheart_server_create_call_session(uuid,uuid,text)'::regprocedure)
    into create_def;
  select pg_get_functiondef('private.joyheart_server_transition_call_session(uuid,uuid,text)'::regprocedure)
    into transition_def;

  if position('joyheart-call-member:' in create_def)=0
     or position('joyheart-call-member:' in transition_def)=0 then
    raise exception 'Call creation and acceptance must share participant locks';
  end if;
  if position('private.joyheart_server_voice_pair' in create_def)=0
     or position('private.joyheart_server_voice_pair' in transition_def)=0 then
    raise exception 'Call creation and acceptance must revalidate the active matched pair';
  end if;
  if position('v_attempts >= 5' in create_def)=0
     or position('interval ''5 minutes''' in create_def)=0 then
    raise exception 'Call invitation rate limit is missing';
  end if;
  if position('interval ''30 seconds''' in create_def)=0
     or position('interval ''30 seconds''' in transition_def)=0 then
    raise exception 'Thirty-second ringing expiry is missing';
  end if;
  if position('p_status=''active'' and exists' in transition_def)=0
     or position('s.id<>p_session_id' in transition_def)=0 then
    raise exception 'Call acceptance must reject participants busy in another call';
  end if;

  if has_function_privilege('anon','public.joyheart_server_create_call_session(uuid,uuid,text)','EXECUTE')
     or has_function_privilege('authenticated','public.joyheart_server_create_call_session(uuid,uuid,text)','EXECUTE')
     or not has_function_privilege('service_role','public.joyheart_server_create_call_session(uuid,uuid,text)','EXECUTE') then
    raise exception 'Call creation wrapper must remain service-role-only';
  end if;
  if has_function_privilege('anon','public.joyheart_server_transition_call_session(uuid,uuid,text)','EXECUTE')
     or has_function_privilege('authenticated','public.joyheart_server_transition_call_session(uuid,uuid,text)','EXECUTE')
     or not has_function_privilege('service_role','public.joyheart_server_transition_call_session(uuid,uuid,text)','EXECUTE') then
    raise exception 'Call transition wrapper must remain service-role-only';
  end if;
end;
$$;
