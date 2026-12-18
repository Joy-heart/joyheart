-- Conversation image security. Synthetic members only. Requires the fixture and
-- 20261218190000_joyheart_conversation_images.sql already applied.
\set ON_ERROR_STOP on

do $$
declare
  v_id uuid;
  v_other uuid;
  v_message uuid;
  v_report uuid;
  v_status text;
  v_body text;
  v_access text;
  v_count integer;
  v_sha text := repeat('ab', 32);
  v_media_b uuid;
  v_message_b uuid;
  v_plain uuid;
  v_report_b uuid;
  v_pending uuid;
  v_width integer;
  v_height integer;
begin
  if exists (
    select 1 from pg_catalog.pg_publication_tables
    where pubname = 'supabase_realtime' and tablename = 'conversation_media'
  ) then
    raise exception 'TEST_FAILED realtime publishes conversation_media';
  end if;

  perform set_config('request.jwt.claim.sub', '11111111-1111-4111-8111-111111111111', true);
  set local role authenticated;
  begin
    perform public.joyheart_send_message('55555555-5555-4555-8555-555555555552', '', null);
    raise exception 'TEST_FAILED empty text send was accepted';
  exception when others then
    if sqlerrm not like '%1 and 4000%' then raise; end if;
  end;
  begin
    perform public.joyheart_send_message('55555555-5555-4555-8555-555555555552', '   ', null);
    raise exception 'TEST_FAILED whitespace text send was accepted';
  exception when others then
    if sqlerrm not like '%1 and 4000%' then raise; end if;
  end;
  begin
    perform public.joyheart_complete_image_upload('30000000-0000-4000-8000-000000000099', '11111111-1111-4111-8111-111111111111', 10, 1, 1, v_sha);
    raise exception 'TEST_FAILED member completed an upload';
  exception when insufficient_privilege then
    null;
  end;

  v_id := public.joyheart_prepare_image_upload('55555555-5555-4555-8555-555555555552', '50000000-0000-4000-8000-000000000001');
  if v_id is null then raise exception 'TEST_FAILED prepare returned null'; end if;
  if public.joyheart_prepare_image_upload('55555555-5555-4555-8555-555555555552', '50000000-0000-4000-8000-000000000001') is distinct from v_id then
    raise exception 'TEST_FAILED idempotency key resumed a different upload';
  end if;
  reset role;
  perform set_config('request.jwt.claim.sub', '22222222-2222-4222-8222-222222222222', true);
  set local role authenticated;
  v_other := public.joyheart_prepare_image_upload('55555555-5555-4555-8555-555555555552', '50000000-0000-4000-8000-000000000001');
  if v_other = v_id then raise exception 'TEST_FAILED another member resumed the upload'; end if;
  reset role;
  perform set_config('request.jwt.claim.sub', '33333333-3333-4333-8333-333333333333', true);
  set local role authenticated;
  begin
    perform public.joyheart_prepare_image_upload('55555555-5555-4555-8555-555555555552', '50000000-0000-4000-8000-000000000009');
    raise exception 'TEST_FAILED outsider prepared an upload';
  exception when others then
    if sqlerrm not like '%unavailable%' then raise; end if;
  end;
  reset role;

  set local role service_role;
  if not exists (select 1 from public.joyheart_media_upload_target(v_id, '11111111-1111-4111-8111-111111111111')) then
    raise exception 'TEST_FAILED upload target missing';
  end if;
  perform public.joyheart_complete_image_upload(v_id, '11111111-1111-4111-8111-111111111111', 128, 32, 32, v_sha);
  perform public.joyheart_complete_image_upload(v_id, '11111111-1111-4111-8111-111111111111', 128, 32, 32, v_sha);
  begin
    perform public.joyheart_complete_image_upload(v_id, '11111111-1111-4111-8111-111111111111', 128, 32, 32, repeat('cd', 32));
    raise exception 'TEST_FAILED mismatched hash was accepted';
  exception when others then
    if sqlerrm not like '%HASH_MISMATCH%' then raise; end if;
  end;
  reset role;

  perform set_config('request.jwt.claim.sub', '11111111-1111-4111-8111-111111111111', true);
  set local role authenticated;
  begin
    perform public.joyheart_commit_image_message('55555555-5555-4555-8555-555555555552', '   ', array[v_id], null);
    raise exception 'TEST_FAILED whitespace caption was accepted';
  exception when others then
    if sqlerrm not like '%1 and 4000%' then raise; end if;
  end;
  v_message := public.joyheart_commit_image_message('55555555-5555-4555-8555-555555555552', '', array[v_id], null);
  reset role;
  select body into v_body from public.messages where id = v_message;
  select status into v_status from public.conversation_media where id = v_id;
  if v_body <> '' or v_status <> 'ready' then
    raise exception 'TEST_FAILED captionless commit body=% status=%', v_body, v_status;
  end if;
  perform set_config('request.jwt.claim.sub', '', true);
  if public.joyheart_authorize_conversation_image(v_id, 'image') <> 'denied' then
    raise exception 'TEST_FAILED authorize without a member returned a path or grant';
  end if;

  perform set_config('request.jwt.claim.sub', '22222222-2222-4222-8222-222222222222', true);
  set local role authenticated;
  if public.joyheart_authorize_conversation_image(v_id, 'image') <> 'image' then
    raise exception 'TEST_FAILED matched member could not read the image';
  end if;
  if public.joyheart_authorize_conversation_image(v_id, 'thumb') <> 'thumb' then
    raise exception 'TEST_FAILED matched member could not read the thumbnail';
  end if;
  reset role;
  perform set_config('request.jwt.claim.sub', '33333333-3333-4333-8333-333333333333', true);
  set local role authenticated;
  if public.joyheart_authorize_conversation_image(v_id, 'image') <> 'denied' then
    raise exception 'TEST_FAILED outsider was authorized';
  end if;
  reset role;

  -- The captionless guard is deferred until commit. Force it now so a
  -- withdraw of the only image fails inside this statement, then return
  -- to deferred so delete can tombstone and withdraw together.
  set constraints conversation_media_captionless_guard immediate;
  begin
    update public.conversation_media set status = 'withdrawn' where id = v_id;
    raise exception 'TEST_FAILED withdrawing the only image committed';
  exception when others then
    if sqlerrm not like '%CAPTIONLESS_IMAGE_REQUIRED%' then raise; end if;
  end;
  set constraints conversation_media_captionless_guard deferred;
  select status into v_status from public.conversation_media where id = v_id;
  if v_status <> 'ready' then raise exception 'TEST_FAILED failed withdrawal changed the image'; end if;

  perform set_config('request.jwt.claim.sub', '11111111-1111-4111-8111-111111111111', true);
  set local role authenticated;
  perform public.joyheart_delete_message(v_message);
  reset role;
  select body into v_body from public.messages where id = v_message;
  if v_body <> '[This message was deleted]' or (select deleted_at is null from public.messages where id = v_message) then
    raise exception 'TEST_FAILED tombstone missing';
  end if;
  select status into v_status from public.conversation_media where id = v_id;
  if v_status <> 'withdrawn' then raise exception 'TEST_FAILED delete did not withdraw the image'; end if;
  select original_body into v_body from private.joyheart_message_evidence where message_id = v_message;
  if v_body <> '' then raise exception 'TEST_FAILED empty caption was not preserved as evidence'; end if;

  set local role service_role;
  perform public.joyheart_complete_image_upload(v_other, '22222222-2222-4222-8222-222222222222', 64, 8, 8, v_sha);
  reset role;
  perform set_config('request.jwt.claim.sub', '11111111-1111-4111-8111-111111111111', true);
  set local role authenticated;
  v_report := public.joyheart_report_member('22222222-2222-4222-8222-222222222222', 'Image concern for review', '55555555-5555-4555-8555-555555555552', null);
  reset role;
  -- The second member's pending image is not on a message, so this report has no hold.
  select count(*) into v_count from private.joyheart_media_evidence where report_id = v_report;
  if v_count <> 0 then raise exception 'TEST_FAILED report without a message stored image evidence'; end if;

  perform set_config('request.jwt.claim.sub', '22222222-2222-4222-8222-222222222222', true);
  set local role authenticated;
  v_message := public.joyheart_commit_image_message('55555555-5555-4555-8555-555555555552', 'A caption', array[v_other], null);
  reset role;
  perform set_config('request.jwt.claim.sub', '11111111-1111-4111-8111-111111111111', true);
  set local role authenticated;
  v_report := public.joyheart_report_member('22222222-2222-4222-8222-222222222222', 'Please review this image', '55555555-5555-4555-8555-555555555552', v_message);
  perform public.joyheart_report_member('22222222-2222-4222-8222-222222222222', 'Please review this image', '55555555-5555-4555-8555-555555555552', v_message);
  reset role;
  select count(*) into v_count from private.joyheart_media_evidence where report_id = v_report and media_id = v_other and copy_status = 'held';
  if v_count <> 1 then raise exception 'TEST_FAILED evidence hold count %', v_count; end if;

  set local role service_role;
  perform public.joyheart_claim_media_evidence_copy(v_report);
  reset role;
  if (select copy_status from private.joyheart_media_evidence where report_id = v_report and media_id = v_other) <> 'copying' then
    raise exception 'TEST_FAILED claim did not enter copying';
  end if;
  set local role service_role;
  if public.joyheart_release_media_evidence_copy(v_report, v_other) <> 'returned_to_held' then
    raise exception 'TEST_FAILED crash during copy did not return to held';
  end if;
  perform public.joyheart_claim_media_evidence_copy(v_report);
  if public.joyheart_finish_media_evidence_copy(v_report, v_other, v_sha) <> 'complete' then
    raise exception 'TEST_FAILED finish';
  end if;
  if public.joyheart_finish_media_evidence_copy(v_report, v_other, v_sha) <> 'already_complete' then
    raise exception 'TEST_FAILED duplicate finish';
  end if;
  reset role;
  select count(*) into v_count from private.joyheart_media_evidence where report_id = v_report and media_id = v_other;
  if v_count <> 1 then raise exception 'TEST_FAILED duplicate evidence row'; end if;
  if (select status from public.conversation_media where id = v_other) <> 'ready' then
    raise exception 'TEST_FAILED evidence copy removed the source image';
  end if;

  perform set_config('request.jwt.claim.sub', '44444444-4444-4444-8444-444444444401', true);
  set local role authenticated;
  if public.joyheart_authorize_report_image(v_report, v_other) <> 'live' then
    raise exception 'TEST_FAILED moderator could not see the live image';
  end if;
  reset role;
  perform set_config('request.jwt.claim.sub', '22222222-2222-4222-8222-222222222222', true);
  set local role authenticated;
  perform public.joyheart_delete_message(v_message);
  reset role;
  perform set_config('request.jwt.claim.sub', '44444444-4444-4444-8444-444444444401', true);
  set local role authenticated;
  if public.joyheart_authorize_report_image(v_report, v_other) <> 'denied' then
    raise exception 'TEST_FAILED moderator saw withdrawn evidence';
  end if;
  reset role;
  perform set_config('request.jwt.claim.sub', '44444444-4444-4444-8444-444444444403', true);
  set local role authenticated;
  v_access := public.joyheart_authorize_report_image(v_report, v_other);
  if v_access <> 'evidence' then
    raise exception 'TEST_FAILED super admin evidence access returned %', v_access;
  end if;
  reset role;

  -- Report images stay on the exact reported message.
  perform set_config('request.jwt.claim.sub', '22222222-2222-4222-8222-222222222222', true);
  set local role authenticated;
  v_media_b := public.joyheart_prepare_image_upload('55555555-5555-4555-8555-555555555552', '50000000-0000-4000-8000-000000000070');
  reset role;
  set local role service_role;
  perform public.joyheart_complete_image_upload(v_media_b, '22222222-2222-4222-8222-222222222222', 32, 4, 4, v_sha);
  reset role;
  perform set_config('request.jwt.claim.sub', '22222222-2222-4222-8222-222222222222', true);
  set local role authenticated;
  v_message_b := public.joyheart_commit_image_message('55555555-5555-4555-8555-555555555552', 'Second image', array[v_media_b], null);
  reset role;
  perform set_config('request.jwt.claim.sub', '11111111-1111-4111-8111-111111111111', true);
  set local role authenticated;
  v_report_b := public.joyheart_report_member('22222222-2222-4222-8222-222222222222', 'Review only this image', '55555555-5555-4555-8555-555555555552', v_message_b);
  v_plain := public.joyheart_report_member('22222222-2222-4222-8222-222222222222', 'Conversation without a message', '55555555-5555-4555-8555-555555555552', null);
  reset role;

  perform set_config('request.jwt.claim.sub', '44444444-4444-4444-8444-444444444401', true);
  set local role authenticated;
  if public.joyheart_authorize_report_image(v_report, v_media_b) <> 'denied' then
    raise exception 'TEST_FAILED report of message A exposed message B';
  end if;
  if public.joyheart_authorize_report_image(v_report_b, v_other) <> 'denied' then
    raise exception 'TEST_FAILED report of message B exposed message A';
  end if;
  if public.joyheart_authorize_report_image(v_report_b, v_media_b) <> 'live' then
    raise exception 'TEST_FAILED moderator could not see the reported message image';
  end if;
  if public.joyheart_authorize_report_image(v_plain, v_media_b) <> 'denied'
     or public.joyheart_authorize_report_image(v_plain, v_other) <> 'denied' then
    raise exception 'TEST_FAILED a report without a message exposed an image';
  end if;
  if exists (select 1 from public.joyheart_list_report_images(v_plain)) then
    raise exception 'TEST_FAILED a report without a message listed images';
  end if;
  if exists (select 1 from public.joyheart_list_report_images(v_report) where media_id = v_media_b) then
    raise exception 'TEST_FAILED message A report listed message B';
  end if;
  if exists (select 1 from public.joyheart_list_report_images(v_report_b) where media_id is distinct from v_media_b) then
    raise exception 'TEST_FAILED message B report listed another image';
  end if;
  if not exists (
    select 1 from public.joyheart_list_report_images(v_report_b)
    where media_id = v_media_b and message_id = v_message_b
  ) then
    raise exception 'TEST_FAILED the reported image was not listed';
  end if;
  reset role;

  perform set_config('request.jwt.claim.sub', '44444444-4444-4444-8444-444444444403', true);
  set local role authenticated;
  if public.joyheart_authorize_report_image(v_report, v_media_b) <> 'denied' then
    raise exception 'TEST_FAILED super admin retrieved an unrelated image';
  end if;
  if public.joyheart_authorize_report_image(v_report, '30000000-0000-4000-8000-000000000099') <> 'denied' then
    raise exception 'TEST_FAILED super admin retrieved a changed media id';
  end if;
  if public.joyheart_authorize_report_image(v_report_b, v_other) <> 'denied' then
    raise exception 'TEST_FAILED evidence from another report was retrieved';
  end if;
  if public.joyheart_authorize_report_image(v_report, v_other) <> 'evidence' then
    raise exception 'TEST_FAILED super admin lost evidence for the reported message';
  end if;
  if exists (select 1 from public.joyheart_list_report_images(v_report) where media_id is distinct from v_other) then
    raise exception 'TEST_FAILED super admin listed an image from another message';
  end if;
  if not exists (
    select 1 from public.joyheart_list_report_images(v_report)
    where media_id = v_other and message_id = v_message
  ) then
    raise exception 'TEST_FAILED super admin could not list the reported evidence image';
  end if;
  reset role;

  -- A pending retry returns stored dimensions and does not create another row or mark it ready.
  perform set_config('request.jwt.claim.sub', '11111111-1111-4111-8111-111111111111', true);
  set local role authenticated;
  v_pending := public.joyheart_prepare_image_upload('55555555-5555-4555-8555-555555555552', '50000000-0000-4000-8000-000000000071');
  begin
    perform public.joyheart_media_pending_resume(v_pending, '11111111-1111-4111-8111-111111111111', '55555555-5555-4555-8555-555555555552');
    raise exception 'TEST_FAILED a member read pending upload metadata';
  exception when insufficient_privilege then
    null;
  end;
  reset role;
  set local role service_role;
  perform public.joyheart_complete_image_upload(v_pending, '11111111-1111-4111-8111-111111111111', 40, 5, 6, v_sha);
  select resume.width, resume.height into v_width, v_height
  from public.joyheart_media_pending_resume(v_pending, '11111111-1111-4111-8111-111111111111', '55555555-5555-4555-8555-555555555552') resume;
  if v_width is distinct from 5 or v_height is distinct from 6 then
    raise exception 'TEST_FAILED pending resume metadata width=% height=%', v_width, v_height;
  end if;
  if exists (
    select 1 from public.joyheart_media_pending_resume(v_pending, '22222222-2222-4222-8222-222222222222', '55555555-5555-4555-8555-555555555552')
  ) then
    raise exception 'TEST_FAILED another owner resumed the upload';
  end if;
  if exists (
    select 1 from public.joyheart_media_pending_resume(v_pending, '11111111-1111-4111-8111-111111111111', '33333333-3333-4333-8333-333333333333')
  ) then
    raise exception 'TEST_FAILED pending resume ignored the conversation';
  end if;
  reset role;
  if (select status from public.conversation_media where id = v_pending) is distinct from 'pending' then
    raise exception 'TEST_FAILED resume marked the upload ready';
  end if;
  select count(*) into v_count from public.conversation_media
  where owner_id = '11111111-1111-4111-8111-111111111111'
    and conversation_id = '55555555-5555-4555-8555-555555555552'
    and idempotency_key = '50000000-0000-4000-8000-000000000071'
    and status in ('receiving', 'pending');
  if v_count <> 1 then raise exception 'TEST_FAILED resume created a duplicate upload'; end if;
  perform set_config('request.jwt.claim.sub', '11111111-1111-4111-8111-111111111111', true);
  set local role authenticated;
  if public.joyheart_prepare_image_upload('55555555-5555-4555-8555-555555555552', '50000000-0000-4000-8000-000000000071') is distinct from v_pending then
    raise exception 'TEST_FAILED retry created a second upload';
  end if;
  reset role;

  if exists (
    select 1 from pg_catalog.pg_proc p
    join pg_catalog.pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'joyheart_authorize_report_image'
      and pg_catalog.pg_get_function_result(p.oid) <> 'text'
  ) then
    raise exception 'TEST_FAILED report authorization returns more than a label';
  end if;
end
$$;
