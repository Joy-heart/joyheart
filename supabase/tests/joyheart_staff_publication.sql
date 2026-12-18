-- Proves staff publication rules on an isolated database. Discovery stays closed.
\set ON_ERROR_STOP on

insert into auth.users(id, email_confirmed_at) values
  ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', now()),
  ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', now()),
  ('cccccccc-cccc-4ccc-8ccc-cccccccccccc', now()),
  ('dddddddd-dddd-4ddd-8ddd-dddddddddddd', now());

insert into public.staff_roles(user_id, role, is_active) values
  ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'admin', true),
  ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 'moderator', true),
  ('cccccccc-cccc-4ccc-8ccc-cccccccccccc', 'super_admin', true),
  ('dddddddd-dddd-4ddd-8ddd-dddddddddddd', 'admin', false);

insert into public.profiles(
  user_id, display_name, age, country, gender, seeking, relationship_intention, publication_status
) values
  ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'Admin', 40, 'KE', 'Woman', 'Men', 'Serious relationship', 'published'),
  ('11111111-1111-4111-8111-111111111111', 'Amina', 29, 'KE', 'Woman', 'Men', 'Serious relationship', 'pending_review'),
  ('22222222-2222-4222-8222-222222222222', 'No Photo', 29, 'KE', 'Woman', 'Men', 'Serious relationship', 'pending_review'),
  ('33333333-3333-4333-8333-333333333333', 'Draft', 29, 'KE', 'Woman', 'Men', 'Serious relationship', 'draft'),
  ('44444444-4444-4444-8444-444444444444', 'Restricted', 29, 'KE', 'Woman', 'Men', 'Serious relationship', 'restricted'),
  ('55555555-5555-4555-8555-555555555555', 'Unconfirmed', 29, 'KE', 'Woman', 'Men', 'Serious relationship', 'pending_review'),
  ('66666666-6666-4666-8666-666666666666', 'Deleted', 29, 'KE', 'Woman', 'Men', 'Serious relationship', 'pending_review'),
  ('77777777-7777-4777-8777-777777777777', 'Banned', 29, 'KE', 'Woman', 'Men', 'Serious relationship', 'pending_review'),
  ('88888888-8888-4888-8888-888888888888', 'Own', 29, 'KE', 'Woman', 'Men', 'Serious relationship', 'pending_review');

insert into auth.users(id, email_confirmed_at, deleted_at, banned_until) values
  ('11111111-1111-4111-8111-111111111111', now(), null, null),
  ('22222222-2222-4222-8222-222222222222', now(), null, null),
  ('33333333-3333-4333-8333-333333333333', now(), null, null),
  ('44444444-4444-4444-8444-444444444444', now(), null, null),
  ('55555555-5555-4555-8555-555555555555', null, null, null),
  ('66666666-6666-4666-8666-666666666666', now(), now(), null),
  ('77777777-7777-4777-8777-777777777777', now(), null, now() + interval '1 day'),
  ('88888888-8888-4888-8888-888888888888', now(), null, null);

insert into public.profile_private(user_id, date_of_birth)
select id, current_date - interval '29 years'
from auth.users
where id <> 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';

insert into public.profile_photos(user_id, moderation_status) values
  ('11111111-1111-4111-8111-111111111111', 'approved'),
  ('22222222-2222-4222-8222-222222222222', 'pending'),
  ('33333333-3333-4333-8333-333333333333', 'approved'),
  ('44444444-4444-4444-8444-444444444444', 'approved'),
  ('55555555-5555-4555-8555-555555555555', 'approved'),
  ('66666666-6666-4666-8666-666666666666', 'approved'),
  ('77777777-7777-4777-8777-777777777777', 'approved'),
  ('88888888-8888-4888-8888-888888888888', 'approved');

insert into public.member_personality_answers(user_id, answers)
select id, '{"communication":"A thoughtful conversation","weekend":"Quiet time and recharging","conflict":"Talk it through calmly","values":"Trust and honesty","affection":"Words and encouragement","pace":"Slow and intentional"}'::jsonb
from auth.users
where id <> 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';

do $$
declare
  v_status text;
  v_rejected boolean;
begin
  perform set_config('request.jwt.claim.sub', '99999999-9999-4999-8999-999999999999', false);
  begin
    perform public.joyheart_publish_member_profile('11111111-1111-4111-8111-111111111111');
    raise exception 'a member published a profile';
  exception when insufficient_privilege then
    if position('JOYHEART_STAFF_REQUIRED' in sqlerrm) = 0 then raise; end if;
  end;

  perform set_config('request.jwt.claim.sub', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', false);
  if exists (select 1 from public.joyheart_list_profiles_pending_publication()) then
    raise exception 'a moderator can see the publication queue';
  end if;
  begin
    perform public.joyheart_publish_member_profile('11111111-1111-4111-8111-111111111111');
    raise exception 'a moderator published a profile';
  exception when insufficient_privilege then
    if position('JOYHEART_STAFF_REQUIRED' in sqlerrm) = 0 then raise; end if;
  end;

  perform set_config('request.jwt.claim.sub', 'dddddddd-dddd-4ddd-8ddd-dddddddddddd', false);
  begin
    perform public.joyheart_publish_member_profile('11111111-1111-4111-8111-111111111111');
    raise exception 'an inactive admin published a profile';
  exception when insufficient_privilege then null;
  end;

  perform set_config('request.jwt.claim.sub', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', false);
  begin
    perform public.joyheart_publish_member_profile('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa');
    raise exception 'an admin published their own profile';
  exception when insufficient_privilege then
    if position('JOYHEART_CANNOT_PUBLISH_OWN_PROFILE' in sqlerrm) = 0 then raise; end if;
  end;

  begin
    perform public.joyheart_publish_member_profile('22222222-2222-4222-8222-222222222222');
    raise exception 'a profile without an approved photo was published';
  exception when raise_exception then
    if position('JOYHEART_PROFILE_NOT_READY' in sqlerrm) = 0 then raise; end if;
  end;
  begin
    perform public.joyheart_publish_member_profile('33333333-3333-4333-8333-333333333333');
    raise exception 'a draft profile was published';
  exception when raise_exception then
    if position('JOYHEART_PROFILE_NOT_PENDING' in sqlerrm) = 0 then raise; end if;
  end;
  begin
    perform public.joyheart_publish_member_profile('44444444-4444-4444-8444-444444444444');
    raise exception 'a restricted profile was published';
  exception when raise_exception then
    if position('JOYHEART_PROFILE_NOT_PENDING' in sqlerrm) = 0 then raise; end if;
  end;
  begin
    perform public.joyheart_publish_member_profile('55555555-5555-4555-8555-555555555555');
    raise exception 'an unconfirmed account was published';
  exception when raise_exception then
    if position('JOYHEART_PROFILE_NOT_READY' in sqlerrm) = 0 then raise; end if;
  end;
  v_rejected := false;
  begin
    perform public.joyheart_publish_member_profile('66666666-6666-4666-8666-666666666666');
  exception when raise_exception then
    if sqlerrm not like '%JOYHEART_PROFILE_NOT_READY%' then
      raise exception 'deleted account was rejected as %', sqlerrm;
    end if;
    v_rejected := true;
  end;
  if not v_rejected then
    raise exception 'publication of a deleted account succeeded';
  end if;
  if exists (
    select 1 from public.profile_publication_reviews
    where profile_user_id = '66666666-6666-4666-8666-666666666666'
  ) then
    raise exception 'a deleted account created an audit row';
  end if;
  if (select publication_status from public.profiles where user_id = '66666666-6666-4666-8666-666666666666')
     is distinct from 'pending_review' then
    raise exception 'a deleted account did not remain unpublished';
  end if;

  v_rejected := false;
  begin
    perform public.joyheart_publish_member_profile('77777777-7777-4777-8777-777777777777');
  exception when raise_exception then
    if sqlerrm not like '%JOYHEART_PROFILE_NOT_READY%' then
      raise exception 'banned account was rejected as %', sqlerrm;
    end if;
    v_rejected := true;
  end;
  if not v_rejected then
    raise exception 'publication of a banned account succeeded';
  end if;
  if exists (
    select 1 from public.profile_publication_reviews
    where profile_user_id = '77777777-7777-4777-8777-777777777777'
  ) then
    raise exception 'a banned account created an audit row';
  end if;
  if (select publication_status from public.profiles where user_id = '77777777-7777-4777-8777-777777777777')
     is distinct from 'pending_review' then
    raise exception 'a banned account did not remain unpublished';
  end if;

  if exists (select 1 from public.profile_publication_reviews) then
    raise exception 'a rejected publication was audited as approved';
  end if;
  if exists (
    select 1 from public.profiles
    where user_id <> 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
      and publication_status = 'published'
  ) then
    raise exception 'a rejected profile became published';
  end if;

  if not exists (
    select 1 from public.joyheart_list_profiles_pending_publication() queued
    where queued.profile_id = '11111111-1111-4111-8111-111111111111'
      and queued.approved_photos = 1
      and queued.answers_complete is true
      and queued.ready is true
  ) then
    raise exception 'the ready profile was not in the staff queue';
  end if;

  v_status := public.joyheart_publish_member_profile('11111111-1111-4111-8111-111111111111');
  if v_status <> 'published' then
    raise exception 'expected published, got %', v_status;
  end if;
  if not exists (
    select 1 from public.profiles
    where user_id = '11111111-1111-4111-8111-111111111111'
      and publication_status = 'published'
      and is_visible is true
  ) then
    raise exception 'the approved profile was not published and visible';
  end if;
  if (select count(*) from public.profile_publication_reviews
      where profile_user_id = '11111111-1111-4111-8111-111111111111'
        and reviewer_id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
        and result = 'published') <> 1 then
    raise exception 'the publication audit row is missing';
  end if;

  perform set_config('request.jwt.claim.sub', 'cccccccc-cccc-4ccc-8ccc-cccccccccccc', false);
  update public.profiles set publication_status = 'pending_review' where user_id = '88888888-8888-4888-8888-888888888888';
  if public.joyheart_publish_member_profile('88888888-8888-4888-8888-888888888888') <> 'published' then
    raise exception 'a super admin could not publish another complete profile';
  end if;
end $$;

set role authenticated;
select set_config('request.jwt.claim.sub', '11111111-1111-4111-8111-111111111111', false);
do $$
begin
  update public.profiles set publication_status = 'paused' where user_id = auth.uid();
  if found then
    raise exception 'a member changed publication_status directly';
  end if;
exception when insufficient_privilege then null;
end $$;
reset role;
do $$
begin
  if (select publication_status from public.profiles where user_id = '11111111-1111-4111-8111-111111111111')
     is distinct from 'published' then
    raise exception 'a member update changed the published profile';
  end if;
end $$;

do $$
declare
  v_queue text := pg_get_function_result('public.joyheart_list_profiles_pending_publication()'::regprocedure);
begin
  if v_queue ~* 'email|date_of_birth|storage_path|banned_until|deleted_at|reviewer'
     or v_queue ~ '(^|[^A-Za-z_])answers([^A-Za-z_]|$)' then
    raise exception 'publication queue exposes private data: %', v_queue;
  end if;
  if has_table_privilege('authenticated', 'public.profile_publication_reviews', 'SELECT')
     or has_table_privilege('anon', 'public.profile_publication_reviews', 'SELECT') then
    raise exception 'members can read the publication audit';
  end if;
  if has_function_privilege('anon', 'public.joyheart_publish_member_profile(uuid)', 'EXECUTE') then
    raise exception 'anonymous callers can publish';
  end if;
  if not has_function_privilege('authenticated', 'public.joyheart_publish_member_profile(uuid)', 'EXECUTE') then
    raise exception 'authenticated execute grant is missing';
  end if;
  if has_function_privilege('authenticated', 'private.joyheart_can_publish_profiles()', 'EXECUTE') then
    raise exception 'the private publisher check is executable by members';
  end if;
end $$;


-- Security: non-string, null, missing, and blank answers must not qualify for publication
do $$
declare
  v_ready boolean;
begin
  -- Numeric answers
  insert into public.member_personality_answers (user_id, answers) values
    ('99999999-9999-4999-8999-999999999999', '{"communication": 1, "weekend": "home", "conflict": "talk", "values": "honesty", "affection": "words", "pace": "slow"}'::jsonb)
  on conflict do nothing;
  insert into public.profiles (user_id, display_name, age, country, gender, seeking, relationship_intention, publication_status)
  values ('99999999-9999-4999-8999-999999999999', 'Numeric', 30, 'KE', 'Woman', 'Men', 'Serious', 'pending_review')
  on conflict do nothing;
  insert into auth.users (id, email_confirmed_at) values ('99999999-9999-4999-8999-999999999999', now()) on conflict do nothing;
  insert into public.profile_private (user_id, date_of_birth) values ('99999999-9999-4999-8999-999999999999', '1990-01-01') on conflict do nothing;
  insert into public.profile_photos (user_id, moderation_status) values ('99999999-9999-4999-8999-999999999999', 'approved') on conflict do nothing;

  v_ready := private.joyheart_profile_ready_for_publication('99999999-9999-4999-8999-999999999999');
  if v_ready then
    raise exception 'numeric answer type qualified for publication';
  end if;

  -- Boolean
  update public.member_personality_answers set answers = '{"communication": true, "weekend": "home", "conflict": "talk", "values": "honesty", "affection": "words", "pace": "slow"}'::jsonb
  where user_id = '99999999-9999-4999-8999-999999999999';
  if private.joyheart_profile_ready_for_publication('99999999-9999-4999-8999-999999999999') then
    raise exception 'boolean answer type qualified for publication';
  end if;

  -- Null
  update public.member_personality_answers set answers = '{"communication": null, "weekend": "home", "conflict": "talk", "values": "honesty", "affection": "words", "pace": "slow"}'::jsonb
  where user_id = '99999999-9999-4999-8999-999999999999';
  if private.joyheart_profile_ready_for_publication('99999999-9999-4999-8999-999999999999') then
    raise exception 'null answer type qualified for publication';
  end if;

  -- Missing key
  update public.member_personality_answers set answers = '{"weekend": "home", "conflict": "talk", "values": "honesty", "affection": "words", "pace": "slow"}'::jsonb
  where user_id = '99999999-9999-4999-8999-999999999999';
  if private.joyheart_profile_ready_for_publication('99999999-9999-4999-8999-999999999999') then
    raise exception 'missing answer key qualified for publication';
  end if;

  -- Blank
  update public.member_personality_answers set answers = '{"communication": "   ", "weekend": "home", "conflict": "talk", "values": "honesty", "affection": "words", "pace": "slow"}'::jsonb
  where user_id = '99999999-9999-4999-8999-999999999999';
  if private.joyheart_profile_ready_for_publication('99999999-9999-4999-8999-999999999999') then
    raise exception 'blank answer qualified for publication';
  end if;

  -- Valid strings should still work
  update public.member_personality_answers set answers = '{"communication": "direct", "weekend": "home", "conflict": "talk", "values": "honesty", "affection": "words", "pace": "slow"}'::jsonb
  where user_id = '99999999-9999-4999-8999-999999999999';
  if not private.joyheart_profile_ready_for_publication('99999999-9999-4999-8999-999999999999') then
    raise exception 'valid string answers did not qualify';
  end if;
end $$;
