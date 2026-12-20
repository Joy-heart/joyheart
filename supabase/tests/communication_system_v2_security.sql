\set ON_ERROR_STOP on
begin;
insert into auth.users(id) values ('00000000-0000-4000-8000-000000000001'),('00000000-0000-4000-8000-000000000002');
insert into public.profile_matches values ('00000000-0000-4000-8000-000000000010','00000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000002','active');
insert into public.conversations values ('00000000-0000-4000-8000-000000000020','00000000-0000-4000-8000-000000000010');
do $$
declare t text;
begin
 foreach t in array array['prompt_rounds','prompt_responses','conversation_call_permissions','call_sessions','conversation_voice_notes'] loop
  if not (select relrowsecurity and relforcerowsecurity from pg_class where oid=format('public.%I',t)::regclass) then raise exception 'RLS/FORCE RLS missing on %',t; end if;
  if has_table_privilege('anon',format('public.%I',t),'SELECT') then raise exception 'anon can SELECT %',t; end if;
  if not has_table_privilege('authenticated',format('public.%I',t),'SELECT') then raise exception 'authenticated cannot SELECT %',t; end if;
  if has_table_privilege('authenticated',format('public.%I',t),'INSERT') or has_table_privilege('authenticated',format('public.%I',t),'UPDATE') or has_table_privilege('authenticated',format('public.%I',t),'DELETE') then raise exception 'authenticated can write directly to %',t; end if;
 end loop;
 if (select public from storage.buckets where id='joyheart-private-voice-notes') then raise exception 'voice bucket must be private'; end if;
 if has_function_privilege('authenticated','public.joyheart_create_call_session(uuid,text)','EXECUTE') or has_function_privilege('authenticated','public.joyheart_transition_call_session(uuid,text)','EXECUTE') then raise exception 'call session control must remain disabled'; end if;
 if has_function_privilege('authenticated','public.joyheart_prepare_voice_note_upload(uuid,text,bigint,integer)','EXECUTE') or has_function_privilege('service_role','public.joyheart_prepare_voice_note_upload(uuid,text,bigint,integer)','EXECUTE') then raise exception 'voice upload preparation must remain disabled'; end if;
end
$$;
-- Server lifecycle RPCs are service-role only; user identity is explicit and
-- is checked against the active, block-aware conversation pair.
do $$
begin
 if has_function_privilege('anon','public.joyheart_server_prepare_voice_note_upload(uuid,uuid,text,bigint,integer)','EXECUTE')
    or has_function_privilege('authenticated','public.joyheart_server_prepare_voice_note_upload(uuid,uuid,text,bigint,integer)','EXECUTE')
    or not has_function_privilege('service_role','public.joyheart_server_prepare_voice_note_upload(uuid,uuid,text,bigint,integer)','EXECUTE') then
   raise exception 'server prepare RPC grants are incorrect';
 end if;
 if has_function_privilege('authenticated','public.joyheart_server_complete_voice_note_upload(uuid,uuid)','EXECUTE')
    or has_function_privilege('authenticated','public.joyheart_server_abandon_voice_note_upload(uuid,uuid)','EXECUTE') then
   raise exception 'authenticated must not execute server lifecycle RPCs';
 end if;
end $$;
set local role service_role;
select set_config('request.jwt.claim.sub','',true);
select id as server_note_id, object_path as server_note_path
 from public.joyheart_server_prepare_voice_note_upload(
  '00000000-0000-4000-8000-000000000020',
  '00000000-0000-4000-8000-000000000001','audio/webm',128,2000
 ) \gset
reset role;
insert into storage.objects(bucket_id,name)
 values('joyheart-private-voice-notes', :'server_note_path');
set local role service_role;
select public.joyheart_server_complete_voice_note_upload(:'server_note_id'::uuid,'00000000-0000-4000-8000-000000000001');
reset role;
reset role;
select set_config('test.server_note_id', :'server_note_id', true);
do $$
begin
 if not (select upload_complete from public.conversation_voice_notes where id=current_setting('test.server_note_id')::uuid) then
   raise exception 'service lifecycle did not complete the uploaded note';
 end if;
end $$;
set local role service_role;
do $$
begin
 begin
  perform * from public.joyheart_server_prepare_voice_note_upload(
   '00000000-0000-4000-8000-000000000020',
   '00000000-0000-4000-8000-000000000099','audio/webm',128,2000);
  raise exception 'non-member actor was accepted';
 exception when insufficient_privilege then null;
 end;
end $$;
reset role;

set local role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000001',true);
select public.joyheart_begin_prompt_round('00000000-0000-4000-8000-000000000020','quick_spark',null) as round_id \gset
select set_config('test.round_id', :'round_id', true);
-- A second start request must reuse the unanswered round, not skip it.
do $test$
declare existing_id uuid := current_setting('test.round_id')::uuid; reused_id uuid;
begin
 reused_id := public.joyheart_begin_prompt_round(
  '00000000-0000-4000-8000-000000000020','deep_dive',null
 );
 if reused_id <> existing_id then raise exception 'concurrent prompt start replaced the open round'; end if;
 if (select count(*) from public.prompt_rounds
     where match_id='00000000-0000-4000-8000-000000000010' and status='answering') <> 1 then
  raise exception 'more than one open prompt round exists';
 end if;
end;
$test$;
select public.joyheart_submit_prompt_response(current_setting('test.round_id')::uuid,'First answer',true);
do $$
declare state record; rid uuid := current_setting('test.round_id')::uuid;
begin
 select * into state from public.joyheart_get_prompt_round_state(rid);
 if state.own_response <> 'First answer' or state.partner_response is not null then raise exception 'first response should remain private'; end if;
end
$$;
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000002',true);
select public.joyheart_submit_prompt_response(current_setting('test.round_id')::uuid,'Second answer',true);
do $$
declare state record; rid uuid := current_setting('test.round_id')::uuid;
begin
 select * into state from public.joyheart_get_prompt_round_state(rid);
 if state.partner_response <> 'First answer' or state.own_response <> 'Second answer' or state.status <> 'revealed' then raise exception 'both responses should reveal only after both submissions'; end if;
end
$$;

-- Call consent is independently mutual, audio-first, and immediately withdrawable.
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000001',true);
do $$
begin
 begin
  perform public.joyheart_set_call_permission('00000000-0000-4000-8000-000000000020','video');
  raise exception 'video permission skipped the audio-first step';
 exception when invalid_parameter_value then null;
 end;
end $$;
select public.joyheart_set_call_permission('00000000-0000-4000-8000-000000000020','audio');
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000002',true);
select public.joyheart_set_call_permission('00000000-0000-4000-8000-000000000020','audio');
do $$
begin
 if (select count(*) from public.conversation_call_permissions where conversation_id='00000000-0000-4000-8000-000000000020' and permission in ('audio','video')) <> 2 then raise exception 'mutual audio consent was not recorded'; end if;
end $$;
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000001',true);
select public.joyheart_set_call_permission('00000000-0000-4000-8000-000000000020','video');
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000002',true);
select public.joyheart_set_call_permission('00000000-0000-4000-8000-000000000020','audio');
do $$
begin
 if (select permission from public.conversation_call_permissions where conversation_id='00000000-0000-4000-8000-000000000020' and user_id='00000000-0000-4000-8000-000000000001') <> 'video' or (select permission from public.conversation_call_permissions where conversation_id='00000000-0000-4000-8000-000000000020' and user_id='00000000-0000-4000-8000-000000000002') <> 'audio' then raise exception 'call permission upgrade/downgrade was not persisted'; end if;
end $$;
select public.joyheart_set_call_permission('00000000-0000-4000-8000-000000000020','none');
do $$
begin
 if (select permission from public.conversation_call_permissions where conversation_id='00000000-0000-4000-8000-000000000020' and user_id='00000000-0000-4000-8000-000000000002') <> 'none' then raise exception 'call consent withdrawal was not immediate'; end if;
end $$;
reset role;
set local role service_role;
select id as pending_note_id from public.joyheart_server_prepare_voice_note_upload(
 '00000000-0000-4000-8000-000000000020',
 '00000000-0000-4000-8000-000000000001','audio/webm',128,2000
) \gset
reset role;
select set_config('test.pending_note_id', :'pending_note_id', true);
-- Pending voice-note metadata must remain invisible to members until the
-- trusted server confirms the stored object and marks the upload complete.
set local role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000001',true);
do $$
begin
 if exists (
   select 1 from public.conversation_voice_notes
   where id=current_setting('test.pending_note_id')::uuid
 ) then
   raise exception 'member could read an incomplete voice upload';
 end if;
end $$;
reset role;
-- A block immediately revokes playback, but must not prevent the sender from
-- revoking their own stored voice note. A different member cannot delete it.
reset role;
insert into public.profile_blocks(blocker_id,blocked_id)
 values('00000000-0000-4000-8000-000000000002','00000000-0000-4000-8000-000000000001');

-- A blocked conversation cannot grant or change call consent. The active-pair
-- lock must reject new permission changes after access has been severed.
set local role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000001',true);
do $$
begin
 begin
  perform public.joyheart_set_call_permission('00000000-0000-4000-8000-000000000020','audio');
  raise exception 'blocked member changed call permission';
 exception when insufficient_privilege then null;
 end;
end $$;
reset role;

-- A pending upload must not become complete after either participant blocks.
set local role service_role;
do $$
begin
 begin
  perform public.joyheart_server_complete_voice_note_upload(
   current_setting('test.pending_note_id')::uuid,
   '00000000-0000-4000-8000-000000000001'
  );
  raise exception 'blocked conversation completed a pending voice upload';
 exception when insufficient_privilege then null;
 end;
end $$;
reset role;
do $$
begin
 if not exists (
   select 1 from public.conversation_voice_notes
   where id=current_setting('test.pending_note_id')::uuid
     and upload_complete=false and deleted_at is null
 ) then
   raise exception 'blocked upload was unexpectedly completed or deleted';
 end if;
end $$;

set local role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000002',true);
do $$
begin
 begin
  perform * from public.joyheart_authorize_voice_note(current_setting('test.server_note_id')::uuid);
  raise exception 'blocked member could still play a voice note';
 exception when insufficient_privilege then null;
 end;
 begin
  perform public.joyheart_delete_voice_note(current_setting('test.server_note_id')::uuid);
  raise exception 'non-sender deleted another member voice note';
 exception when insufficient_privilege then null;
 end;
end $$;

select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000001',true);
do $$
begin
 begin
  perform * from public.joyheart_authorize_voice_note(current_setting('test.server_note_id')::uuid);
  raise exception 'sender could still play a voice note after block';
 exception when insufficient_privilege then null;
 end;
 perform public.joyheart_delete_voice_note(current_setting('test.server_note_id')::uuid);
end $$;
reset role;
-- Deleted rows are intentionally hidden by member RLS; inspect the tombstone
-- as the database owner so the test verifies deletion without weakening RLS.
do $$
begin
 if not exists (
   select 1 from public.conversation_voice_notes
   where id=current_setting('test.server_note_id')::uuid and deleted_at is not null
 ) then
   raise exception 'sender could not revoke their own voice note after block';
 end if;
end $$;
reset role;
-- A different service-side actor cannot abandon this pending upload.
-- The actual sender can still abandon it after the block, without requiring
-- the conversation to remain active.
set local role service_role;
select public.joyheart_server_abandon_voice_note_upload(
 current_setting('test.pending_note_id')::uuid,
 '00000000-0000-4000-8000-000000000002'
);
reset role;
do $$
begin
 if not exists (
   select 1 from public.conversation_voice_notes
   where id=current_setting('test.pending_note_id')::uuid
     and upload_complete=false and deleted_at is null
 ) then
   raise exception 'another actor was able to abandon a pending voice upload';
 end if;
end $$;
set local role service_role;
select public.joyheart_server_abandon_voice_note_upload(
 current_setting('test.pending_note_id')::uuid,
 '00000000-0000-4000-8000-000000000001'
);
reset role;
do $$
begin
 if not exists (
   select 1 from public.conversation_voice_notes
   where id=current_setting('test.pending_note_id')::uuid
     and upload_complete=false and deleted_at is not null
 ) then
   raise exception 'pending upload was not safely abandoned after block';
 end if;
end $$;
-- Private voice objects must not be readable or writable through member roles.
set local role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000001',true);
do $$
begin
 begin
  if exists (
    select 1 from storage.objects
    where bucket_id='joyheart-private-voice-notes'
  ) then
    raise exception 'authenticated member can read private voice objects';
  end if;
 exception when insufficient_privilege then null;
 end;
 begin
  insert into storage.objects(bucket_id,name)
   values('joyheart-private-voice-notes','client-forbidden/test-object');
  raise exception 'authenticated member can write private voice objects';
 exception when insufficient_privilege then null;
 end;
end $$;
reset role;
set local role anon;
do $$
begin
 begin
  if exists (
    select 1 from storage.objects
    where bucket_id='joyheart-private-voice-notes'
  ) then
    raise exception 'anonymous role can read private voice objects';
  end if;
 exception when insufficient_privilege then null;
 end;
end $$;
reset role;
rollback;