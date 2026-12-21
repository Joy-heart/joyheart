\set ON_ERROR_STOP on
insert into auth.users(id) values
 ('00000000-0000-4000-8000-000000000001'),
 ('00000000-0000-4000-8000-000000000002');
insert into public.profile_matches(id,member_low,member_high,status)
 values ('10000000-0000-4000-8000-000000000001',
 '00000000-0000-4000-8000-000000000001',
 '00000000-0000-4000-8000-000000000002','active');
insert into public.conversations(id,match_id)
 values ('20000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000001');
insert into public.messages(id,conversation_id,sender_id)
 values ('30000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000001',
 '00000000-0000-4000-8000-000000000001');
do $$
begin
 if (select count(*) from public.member_notifications) <> 1 then
   raise exception 'expected one notification for the other match member';
 end if;
 if not exists (
   select 1 from public.member_notifications
   where recipient_id='00000000-0000-4000-8000-000000000002'
     and actor_id='00000000-0000-4000-8000-000000000001'
     and message_id='30000000-0000-4000-8000-000000000001'
 ) then raise exception 'notification recipient/actor mismatch'; end if;
 if has_column_privilege('authenticated','public.member_notifications','actor_id','UPDATE') then
   raise exception 'authenticated users must not update actor_id';
 end if;
 if not has_column_privilege('authenticated','public.member_notifications','read_at','UPDATE') then
   raise exception 'authenticated users must be able to mark read_at';
 end if;
end $$;
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000002',false);
set role authenticated;
update public.member_notifications set read_at=pg_catalog.now()
 where recipient_id='00000000-0000-4000-8000-000000000002';
reset role;
do $$
begin
 if (select count(*) from public.member_notifications where read_at is not null) <> 1 then
   raise exception 'recipient could not mark notification read';
 end if;
end $$;
insert into public.conversation_member_prefs(user_id,conversation_id,notifications)
 values ('00000000-0000-4000-8000-000000000002','20000000-0000-4000-8000-000000000001','muted');
insert into public.messages(id,conversation_id,sender_id)
 values ('30000000-0000-4000-8000-000000000002','20000000-0000-4000-8000-000000000001',
 '00000000-0000-4000-8000-000000000001');
do $$
begin
 if (select count(*) from public.member_notifications) <> 1 then
   raise exception 'muted conversation generated a notification';
 end if;
end $$;
