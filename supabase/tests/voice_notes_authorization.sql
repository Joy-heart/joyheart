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
insert into storage.objects(bucket_id,name)
values ('joyheart-private-voice-notes',
        'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb/cccccccc-cccc-4ccc-8ccc-cccccccccccc');

insert into public.conversation_voice_notes(
 id,conversation_id,sender_id,object_path,mime_type,byte_size,duration_ms,upload_complete
) values (
 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
 '11111111-1111-4111-8111-111111111111',
 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb/cccccccc-cccc-4ccc-8ccc-cccccccccccc',
 'audio/aac',128,1000,true
);

-- Both active participants can read the metadata row through RLS and authorize playback.
set local role authenticated;
select set_config('request.jwt.claim.sub','11111111-1111-4111-8111-111111111111',true);
do $$
begin
  if (select count(*) from public.conversation_voice_notes
      where id='cccccccc-cccc-4ccc-8ccc-cccccccccccc') <> 1 then
    raise exception 'sender cannot read active conversation voice note';
  end if;
  if not exists(select 1 from public.joyheart_authorize_voice_note(
      'cccccccc-cccc-4ccc-8ccc-cccccccccccc')) then
    raise exception 'sender playback authorization failed';
  end if;
end $$;

select set_config('request.jwt.claim.sub','22222222-2222-4222-8222-222222222222',true);
do $$
begin
  if (select count(*) from public.conversation_voice_notes
      where id='cccccccc-cccc-4ccc-8ccc-cccccccccccc') <> 1 then
    raise exception 'receiver cannot read active conversation voice note';
  end if;
  if not exists(select 1 from public.joyheart_authorize_voice_note(
      'cccccccc-cccc-4ccc-8ccc-cccccccccccc')) then
    raise exception 'receiver playback authorization failed';
  end if;
  begin
    perform * from public.joyheart_authorize_voice_note_delete(
      'cccccccc-cccc-4ccc-8ccc-cccccccccccc');
    raise exception 'receiver unexpectedly authorized to delete sender recording';
  exception when insufficient_privilege then
    null;
  end;
end $$;

select set_config('request.jwt.claim.sub','33333333-3333-4333-8333-333333333333',true);
do $$
begin
  if (select count(*) from public.conversation_voice_notes
      where id='cccccccc-cccc-4ccc-8ccc-cccccccccccc') <> 0 then
    raise exception 'unrelated user can read voice-note metadata';
  end if;
  begin
    perform * from public.joyheart_authorize_voice_note(
      'cccccccc-cccc-4ccc-8ccc-cccccccccccc');
    raise exception 'unrelated user unexpectedly authorized for playback';
  exception when insufficient_privilege then
    null;
  end;
end $$;

-- Return to the sender: ownership-only deletion must remain available.
select set_config('request.jwt.claim.sub','11111111-1111-4111-8111-111111111111',true);
select public.joyheart_delete_voice_note('cccccccc-cccc-4ccc-8ccc-cccccccccccc');

reset role;
do $$
begin
  if (select deleted_at is null from public.conversation_voice_notes
      where id='cccccccc-cccc-4ccc-8ccc-cccccccccccc') then
    raise exception 'sender deletion RPC did not soft-delete the note';
  end if;
end $$;

rollback;
