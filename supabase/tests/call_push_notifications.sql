\set ON_ERROR_STOP on
insert into auth.users(id) values
 ('00000000-0000-4000-8000-000000000001'),
 ('00000000-0000-4000-8000-000000000002'),
 ('00000000-0000-4000-8000-000000000003');
insert into public.profiles(user_id,display_name) values
 ('00000000-0000-4000-8000-000000000001','Caller One'),
 ('00000000-0000-4000-8000-000000000002','Callee Two'),
 ('00000000-0000-4000-8000-000000000003','Other Three');
insert into public.profile_matches(id,member_low,member_high,status) values
 ('10000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000002','active'),
 ('10000000-0000-4000-8000-000000000002','00000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000003','inactive');
insert into public.conversations(id,match_id) values
 ('20000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000001'),
 ('20000000-0000-4000-8000-000000000002','10000000-0000-4000-8000-000000000002');
-- A valid ringing session creates exactly one notification for the callee.
insert into public.call_sessions(id,conversation_id,caller_id,callee_id,call_type)
 values ('30000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000001',
 '00000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000002','audio');
do $$
begin
 if (select count(*) from public.member_notifications where kind='call') <> 1 then
   raise exception 'expected exactly one call notification';
 end if;
 if not exists(select 1 from public.member_notifications where call_session_id='30000000-0000-4000-8000-000000000001'
   and recipient_id='00000000-0000-4000-8000-000000000002' and actor_id='00000000-0000-4000-8000-000000000001') then
   raise exception 'call notification recipient or actor is incorrect';
 end if;
 if has_function_privilege('anon','public.joyheart_server_discover_incoming_call(uuid)','EXECUTE')
   or has_function_privilege('authenticated','public.joyheart_server_discover_incoming_call(uuid)','EXECUTE') then
   raise exception 'incoming-call discovery must not be executable by anon or authenticated';
 end if;
 if not has_function_privilege('service_role','public.joyheart_server_discover_incoming_call(uuid)','EXECUTE') then
   raise exception 'service_role must execute incoming-call discovery';
 end if;
end $$;
-- An inactive match must never create a notification.
insert into public.call_sessions(id,conversation_id,caller_id,callee_id,call_type)
 values ('30000000-0000-4000-8000-000000000002','20000000-0000-4000-8000-000000000002',
 '00000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000003','video');
do $$
begin
 if exists(select 1 from public.member_notifications where call_session_id='30000000-0000-4000-8000-000000000002') then
   raise exception 'inactive match generated a call notification';
 end if;
end $$;
-- Status transitions update the persistent notification title.
update public.call_sessions set status='rejected', updated_at=now()
 where id='30000000-0000-4000-8000-000000000001';
do $$
begin
 if (select title from public.member_notifications where call_session_id='30000000-0000-4000-8000-000000000001') <> 'Declined audio call' then
   raise exception 'rejected call did not update notification title';
 end if;
end $$;
-- Expiry returns false for a fresh call, then marks an old invitation missed.
insert into public.call_sessions(id,conversation_id,caller_id,callee_id,call_type)
 values ('30000000-0000-4000-8000-000000000003','20000000-0000-4000-8000-000000000001',
 '00000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000002','video');
do $$
begin
 if private.joyheart_server_expire_call_session('30000000-0000-4000-8000-000000000003') then
   raise exception 'fresh call must not expire';
 end if;
end $$;
update public.call_sessions set created_at=now()-interval '90 seconds'
 where id='30000000-0000-4000-8000-000000000003';
do $$
begin
 if not private.joyheart_server_expire_call_session('30000000-0000-4000-8000-000000000003') then
   raise exception 'old ringing call should expire';
 end if;
 if (select status from public.call_sessions where id='30000000-0000-4000-8000-000000000003') <> 'missed' then
   raise exception 'expired call status was not missed';
 end if;
 if (select title from public.member_notifications where call_session_id='30000000-0000-4000-8000-000000000003') <> 'Missed video call' then
   raise exception 'missed call notification title was not synchronized';
 end if;
end $$;
-- Discovery is callee-scoped and must not return another member's invitation.
insert into public.call_sessions(id,conversation_id,caller_id,callee_id,call_type)
 values ('30000000-0000-4000-8000-000000000004','20000000-0000-4000-8000-000000000001',
 '00000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000002','audio');
do $$
declare v_count integer;
begin
 select count(*) into v_count from private.joyheart_server_discover_incoming_call('00000000-0000-4000-8000-000000000003');
 if v_count <> 0 then raise exception 'discovery leaked call to non-callee'; end if;
 select count(*) into v_count from private.joyheart_server_discover_incoming_call('00000000-0000-4000-8000-000000000002');
 if v_count <> 1 then raise exception 'callee did not discover their incoming call'; end if;
end $$;
