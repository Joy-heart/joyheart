-- Run after the voice-notes-only migration and prerequisite fixture.
-- Exercises real PostgreSQL roles, RLS and member RPC grants.
begin;

insert into auth.users(id) values
 ('11111111-1111-4111-8111-111111111111'),
 ('22222222-2222-4222-8222-222222222222'),
 ('33333333-3333-4333-8333-333333333333')
on conflict do nothing;

insert into public.profile_matches(id,member_low,member_high,status)
values ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
        '11111111-1111-4111-8111-111111111111',
        '22222222-2222-4222-8222-222222222222','active');
insert into public.conversations(id,match_id)
values ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
        'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa');

-- Create the voice note through the approved server lifecycle RPC. The direct
-- table INSERT is intentionally blocked by the write guard.
select id as voice_note_id, object_path as voice_note_path
from public.joyheart_server_prepare_voice_note_upload(
 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
 '11111111-1111-4111-8111-111111111111',
 'audio/aac',128,1000
) \gset
insert into storage.objects(bucket_id,name)
values ('joyheart-private-voice-notes', :'voice_note_path');
select public.joyheart_server_complete_voice_note_upload(
 :'voice_note_id'::uuid,'11111111-1111-4111-8111-111111111111'
);
select set_config('test.voice_note_id', :'voice_note_id', true);

-- Both active participants can read the metadata row through RLS and authorize playback.
set local role authenticated;
select set_config('request.jwt.claim.sub','11111111-1111-4111-8111-111111111111',true);
do $$
begin
  if (select count(*) from public.conversation_voice_notes
      where id=current_setting('test.voice_note_id')::uuid) <> 1 then
    raise exception 'sender cannot read active conversation voice note';
  end if;
  if not exists(select 1 from public.joyheart_authorize_voice_note(
      current_setting('test.voice_note_id')::uuid)) then
    raise exception 'sender playback authorization failed';
  end if;
end $$;

select set_config('request.jwt.claim.sub','22222222-2222-4222-8222-222222222222',true);
do $$
begin
  if (select count(*) from public.conversation_voice_notes
      where id=current_setting('test.voice_note_id')::uuid) <> 1 then
    raise exception 'receiver cannot read active conversation voice note';
  end if;
  if not exists(select 1 from public.joyheart_authorize_voice_note(
      current_setting('test.voice_note_id')::uuid)) then
    raise exception 'receiver playback authorization failed';
  end if;
  begin
    perform * from public.joyheart_authorize_voice_note_delete(
      current_setting('test.voice_note_id')::uuid);
    raise exception 'receiver unexpectedly authorized to delete sender recording';
  exception when insufficient_privilege then
    null;
  end;
end $$;

select set_config('request.jwt.claim.sub','33333333-3333-4333-8333-333333333333',true);
do $$
begin
  if (select count(*) from public.conversation_voice_notes
      where id=current_setting('test.voice_note_id')::uuid) <> 0 then
    raise exception 'unrelated user can read voice-note metadata';
  end if;
  begin
    perform * from public.joyheart_authorize_voice_note(
      current_setting('test.voice_note_id')::uuid);
    raise exception 'unrelated user unexpectedly authorized for playback';
  exception when insufficient_privilege then
    null;
  end;
end $$;

-- Return to the sender: ownership-only deletion must remain available.
select set_config('request.jwt.claim.sub','11111111-1111-4111-8111-111111111111',true);
select public.joyheart_delete_voice_note(:'voice_note_id'::uuid);

reset role;
do $$
begin
  if (select deleted_at is null from public.conversation_voice_notes
      where id=current_setting('test.voice_note_id')::uuid) then
    raise exception 'sender deletion RPC did not soft-delete the note';
  end if;
end $$;

rollback;
