\set ON_ERROR_STOP on
begin;

insert into auth.users(id) values
 ('00000000-0000-4000-8000-000000000001'),
 ('00000000-0000-4000-8000-000000000002'),
 ('00000000-0000-4000-8000-000000000003');
insert into public.profile_matches(id,member_low,member_high,status)
 values('00000000-0000-4000-8000-000000000010',
 '00000000-0000-4000-8000-000000000001',
 '00000000-0000-4000-8000-000000000002','active');
insert into public.conversations(id,match_id)
 values('00000000-0000-4000-8000-000000000020',
 '00000000-0000-4000-8000-000000000010');
insert into public.profile_matches(id,member_low,member_high,status)
 values('00000000-0000-4000-8000-000000000011',
 '00000000-0000-4000-8000-000000000001',
 '00000000-0000-4000-8000-000000000003','active');
insert into public.conversations(id,match_id)
 values('00000000-0000-4000-8000-000000000021',
 '00000000-0000-4000-8000-000000000011');
select set_config('joyheart.v2_rpc_write','on',true);
insert into public.conversation_call_permissions(conversation_id,user_id,permission) values
 ('00000000-0000-4000-8000-000000000020','00000000-0000-4000-8000-000000000001','audio'),
 ('00000000-0000-4000-8000-000000000020','00000000-0000-4000-8000-000000000002','audio');

-- Protected SFU tables have forced RLS and no direct privileges, even for service_role.
do $$
declare t text;
begin
 foreach t in array array['call_sfu_participant_sessions','call_sfu_session_reservations','call_sfu_mutation_locks'] loop
  if not (select relrowsecurity and relforcerowsecurity from pg_class where oid=format('public.%I',t)::regclass) then
   raise exception 'RLS/FORCE RLS missing on %',t;
  end if;
  if has_table_privilege('service_role',format('public.%I',t),'SELECT')
     or has_table_privilege('service_role',format('public.%I',t),'INSERT')
     or has_table_privilege('service_role',format('public.%I',t),'UPDATE')
     or has_table_privilege('service_role',format('public.%I',t),'DELETE') then
   raise exception 'service_role has direct table access to %',t;
  end if;
 end loop;
 if has_function_privilege('anon','public.joyheart_server_create_call_session(uuid,uuid,text)','EXECUTE')
  or has_function_privilege('authenticated','public.joyheart_server_create_call_session(uuid,uuid,text)','EXECUTE')
  or not has_function_privilege('service_role','public.joyheart_server_create_call_session(uuid,uuid,text)','EXECUTE') then
  raise exception 'call lifecycle RPC grants are incorrect';
 end if;
 if has_function_privilege('authenticated','public.joyheart_server_get_own_sfu_session(uuid,uuid)','EXECUTE')
  or not has_function_privilege('service_role','public.joyheart_server_get_own_sfu_session(uuid,uuid)','EXECUTE') then
  raise exception 'own SFU lookup grants are incorrect';
 end if;
 if has_function_privilege('authenticated','public.joyheart_server_heartbeat_call_session(uuid,uuid)','EXECUTE')
  or not has_function_privilege('service_role','public.joyheart_server_heartbeat_call_session(uuid,uuid)','EXECUTE') then
  raise exception 'call heartbeat grants are incorrect';
 end if;
 if has_function_privilege('anon','public.joyheart_server_get_sfu_peer_session_version(uuid,uuid)','EXECUTE')
  or has_function_privilege('authenticated','public.joyheart_server_get_sfu_peer_session_version(uuid,uuid)','EXECUTE')
  or not has_function_privilege('service_role','public.joyheart_server_get_sfu_peer_session_version(uuid,uuid)','EXECUTE') then
  raise exception 'peer SFU version lookup grants are incorrect';
 end if;
 if has_function_privilege('anon','public.joyheart_server_get_sfu_peer_session_snapshot(uuid,uuid)','EXECUTE')
  or has_function_privilege('authenticated','public.joyheart_server_get_sfu_peer_session_snapshot(uuid,uuid)','EXECUTE')
  or not has_function_privilege('service_role','public.joyheart_server_get_sfu_peer_session_snapshot(uuid,uuid)','EXECUTE') then
  raise exception 'peer SFU snapshot lookup grants are incorrect';
 end if;
 if (select prosecdef from pg_proc where oid='private.joyheart_server_get_sfu_peer_session_version(uuid,uuid)'::regprocedure) is not true then
  raise exception 'peer SFU version lookup must remain security definer';
 end if;
end $$;

set local role service_role;
select id as call_id from public.joyheart_server_create_call_session(
 '00000000-0000-4000-8000-000000000020',
 '00000000-0000-4000-8000-000000000001','audio'
) \gset
select set_config('test.call_id', :'call_id', true);
select id from public.joyheart_server_transition_call_session(
 current_setting('test.call_id')::uuid,
 '00000000-0000-4000-8000-000000000002','active'
);
reset role;

-- The peer version changes when the other participant replaces its SFU locator.
insert into public.call_sfu_participant_sessions(call_session_id,user_id,provider_session_id) values
 (current_setting('test.call_id')::uuid,'00000000-0000-4000-8000-000000000001','provider-session-caller-v1'),
 (current_setting('test.call_id')::uuid,'00000000-0000-4000-8000-000000000002','provider-session-callee-v1');
set local role service_role;
select set_config('test.peer_version_before',peer_session_updated_at::text,true)
 from public.joyheart_server_get_sfu_peer_session_version(
  current_setting('test.call_id')::uuid,'00000000-0000-4000-8000-000000000001'
 );
reset role;
update public.call_sfu_participant_sessions
 set provider_session_id='provider-session-callee-v2',updated_at=now()+interval '1 second'
 where call_session_id=current_setting('test.call_id')::uuid
   and user_id='00000000-0000-4000-8000-000000000002';
set local role service_role;
select set_config('test.peer_version_after',peer_session_updated_at::text,true)
 from public.joyheart_server_get_sfu_peer_session_version(
  current_setting('test.call_id')::uuid,'00000000-0000-4000-8000-000000000001'
 );
reset role;
do $test$
begin
 if current_setting('test.peer_version_after')::timestamptz <= current_setting('test.peer_version_before')::timestamptz then
  raise exception 'peer SFU version did not change after session replacement';
 end if;
end $test$;
set local role service_role;
select set_config('test.peer_snapshot_id',peer_provider_session_id,true),
       set_config('test.peer_snapshot_version',peer_session_updated_at::text,true)
 from public.joyheart_server_get_sfu_peer_session_snapshot(
  current_setting('test.call_id')::uuid,'00000000-0000-4000-8000-000000000001'
 );
reset role;
do $test$
begin
 if current_setting('test.peer_snapshot_id') <> 'provider-session-callee-v2'
    or current_setting('test.peer_snapshot_version')::timestamptz
       <> current_setting('test.peer_version_after')::timestamptz then
  raise exception 'atomic peer SFU snapshot did not return matching locator and version';
 end if;
end $test$;

-- A participant must not accept a second call while already active in another
-- conversation. Insert a ringing row as the privileged fixture owner to model
-- a race where a second device already obtained an invitation.
reset role;
select set_config('joyheart.v2_rpc_write','on',true);
insert into public.call_sessions(conversation_id,caller_id,callee_id,call_type)
 values('00000000-0000-4000-8000-000000000021',
 '00000000-0000-4000-8000-000000000001',
 '00000000-0000-4000-8000-000000000003','audio')
 returning id as competing_call_id \gset
select set_config('test.competing_call_id', :'competing_call_id', true);
set local role service_role;
do $guard$
begin
  begin
    perform * from public.joyheart_server_transition_call_session(
      current_setting('test.competing_call_id')::uuid,
      '00000000-0000-4000-8000-000000000003','active'
    );
    raise exception 'a member accepted a second simultaneous call';
  exception when sqlstate '23505' then
    null;
  end;
end $guard$;
select id from public.joyheart_server_transition_call_session(
 current_setting('test.competing_call_id')::uuid,
 '00000000-0000-4000-8000-000000000003','rejected'
);

select public.joyheart_server_heartbeat_call_session(
 current_setting('test.call_id')::uuid,
 '00000000-0000-4000-8000-000000000001'
);
select * from public.joyheart_server_register_sfu_session(
 current_setting('test.call_id')::uuid,
 '00000000-0000-4000-8000-000000000001','provider-session-one'
);
select * from public.joyheart_server_register_sfu_session(
 current_setting('test.call_id')::uuid,
 '00000000-0000-4000-8000-000000000002','provider-session-two'
);
do $$
begin
 if (select own_provider_session_id from public.joyheart_server_get_own_sfu_session(
   current_setting('test.call_id')::uuid,'00000000-0000-4000-8000-000000000001')) <> 'provider-session-caller-v1' then
  raise exception 'protected own-session RPC returned the wrong session';
 end if;
 if (select peer_provider_session_id from public.joyheart_server_get_sfu_peer_session(
   current_setting('test.call_id')::uuid,'00000000-0000-4000-8000-000000000001')) <> 'provider-session-callee-v2' then
  raise exception 'protected peer-session RPC returned the wrong session';
 end if;
end $$;
select mutation_token as token from public.joyheart_server_claim_sfu_mutation(
 current_setting('test.call_id')::uuid,'00000000-0000-4000-8000-000000000001',null
) \gset
select set_config('test.mutation_token', :'token', true);
do $$
begin
 if (select claimed from public.joyheart_server_claim_sfu_mutation(
  current_setting('test.call_id')::uuid,'00000000-0000-4000-8000-000000000001',null)) then
  raise exception 'concurrent SFU mutation claim was not rejected';
 end if;
 if not public.joyheart_server_release_sfu_mutation(
  current_setting('test.call_id')::uuid,'00000000-0000-4000-8000-000000000001',
  current_setting('test.mutation_token')::uuid) then
  raise exception 'valid SFU mutation lease could not be released';
 end if;
end $$;
reset role;

-- Withdrawing call consent must terminate the active call in the same transaction.
set local role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000001',true);
select set_config('request.jwt.claims','{"sub":"00000000-0000-4000-8000-000000000001","role":"authenticated"}',true);
select public.joyheart_set_call_permission(
 '00000000-0000-4000-8000-000000000020','none'
);
reset role;

do $test$
begin
 if exists (
   select 1 from public.call_sessions
   where id=current_setting('test.call_id')::uuid and status <> 'ended'
 ) then
   raise exception 'withdrawing consent did not end the active call';
 end if;
end $test$;


-- Restore consent, create another active call, and verify a block ends it too.
set local role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000001',true);
select set_config('request.jwt.claims','{"sub":"00000000-0000-4000-8000-000000000001","role":"authenticated"}',true);
select public.joyheart_set_call_permission(
 '00000000-0000-4000-8000-000000000020','audio'
);
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000002',true);
select set_config('request.jwt.claims','{"sub":"00000000-0000-4000-8000-000000000002","role":"authenticated"}',true);
select public.joyheart_set_call_permission(
 '00000000-0000-4000-8000-000000000020','audio'
);
reset role;

-- The caller must be able to cancel an unanswered invitation.
set local role service_role;
select id as cancelled_call_id from public.joyheart_server_create_call_session(
 '00000000-0000-4000-8000-000000000020',
 '00000000-0000-4000-8000-000000000001','audio'
) \gset
select set_config('test.cancelled_call_id', :'cancelled_call_id', true);
select id from public.joyheart_server_transition_call_session(
 current_setting('test.cancelled_call_id')::uuid,
 '00000000-0000-4000-8000-000000000001','ended'
);
reset role;
do $test$
begin
 if exists (
   select 1 from public.call_sessions
   where id=current_setting('test.cancelled_call_id')::uuid and status <> 'ended'
 ) then
   raise exception 'caller could not cancel a ringing invitation';
 end if;
end $test$;

set local role service_role;
select id as second_call_id from public.joyheart_server_create_call_session(
 '00000000-0000-4000-8000-000000000020',
 '00000000-0000-4000-8000-000000000001','audio'
) \gset
select set_config('test.second_call_id', :'second_call_id', true);
select id from public.joyheart_server_transition_call_session(
 current_setting('test.second_call_id')::uuid,
 '00000000-0000-4000-8000-000000000002','active'
);
reset role;

-- An active call with no heartbeat for two minutes is expired on the next invite.
update public.call_sessions
   set updated_at = now() - interval '3 minutes'
 where id = current_setting('test.second_call_id')::uuid;

set local role service_role;
select id as third_call_id from public.joyheart_server_create_call_session(
 '00000000-0000-4000-8000-000000000020',
 '00000000-0000-4000-8000-000000000001','audio'
) \gset
select set_config('test.third_call_id', :'third_call_id', true);
reset role;

do $test$
begin
 if exists (
   select 1 from public.call_sessions
   where id=current_setting('test.second_call_id')::uuid and status <> 'ended'
 ) then
   raise exception 'stale active call was not expired before a new invitation';
 end if;
end $test$;

insert into public.profile_blocks(blocker_id,blocked_id) values
 ('00000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000002');

do $test$
begin
 if exists (
   select 1 from public.call_sessions
   where id=current_setting('test.third_call_id')::uuid and status <> 'ended'
 ) then
   raise exception 'blocking a member did not end the ringing invitation';
 end if;
end $test$;


-- PostgREST matches named JSON keys to public function argument names.
do $test$
declare v_names text[];
begin
 select p.proargnames into v_names
 from pg_proc p
 join pg_namespace n on n.oid=p.pronamespace
 where n.nspname='public'
   and p.proname='joyheart_server_get_sfu_peer_session_snapshot'
   and pg_get_function_identity_arguments(p.oid)='uuid, uuid';
 if v_names[1] <> 'p_call_session_id' or v_names[2] <> 'p_actor_id' then
   raise exception 'public peer snapshot RPC arguments are not named for PostgREST: %',v_names;
 end if;
 if not has_function_privilege('service_role',
      'public.joyheart_server_get_sfu_peer_session_snapshot(uuid,uuid)','EXECUTE')
    or has_function_privilege('authenticated',
      'public.joyheart_server_get_sfu_peer_session_snapshot(uuid,uuid)','EXECUTE')
    or has_function_privilege('anon',
      'public.joyheart_server_get_sfu_peer_session_snapshot(uuid,uuid)','EXECUTE')
    or has_function_privilege('public',
      'public.joyheart_server_get_sfu_peer_session_snapshot(uuid,uuid)','EXECUTE') then
   raise exception 'public peer snapshot RPC privilege boundary changed';
 end if;
end $test$;

rollback;
