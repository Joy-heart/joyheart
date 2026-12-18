-- Comprehensive database-level security tests for automatic profile publication.
-- Run after the automatic-publication migration. Uses ON_ERROR_STOP.
\set ON_ERROR_STOP on

-- Eligible member with approved photo
insert into auth.users(id, email_confirmed_at, deleted_at, banned_until) values
  ('c1111111-1111-4111-8111-111111111111', now(), null, null),
  ('c2222222-2222-4222-8222-222222222222', null, null, null),
  ('c3333333-3333-4333-8333-333333333333', now(), null, null),
  ('c4444444-4444-4444-8444-444444444444', now(), null, null),
  ('c5555555-5555-4555-8555-555555555555', now(), now(), null),
  ('c6666666-6666-4666-8666-666666666666', now(), null, now() + interval '1 day'),
  ('c7777777-7777-4777-8777-777777777777', now(), null, null),
  ('c8888888-8888-4888-8888-888888888888', now(), null, null)
on conflict do nothing;

insert into public.profiles (user_id, display_name, age, country, gender, seeking, relationship_intention, publication_status)
values
  ('c1111111-1111-4111-8111-111111111111', 'Eligible', 28, 'KE', 'Woman', 'Men', 'Serious', 'draft'),
  ('c2222222-2222-4222-8222-222222222222', 'Unverified', 28, 'KE', 'Woman', 'Men', 'Serious', 'draft'),
  ('c3333333-3333-4333-8333-333333333333', 'PendingPhoto', 28, 'KE', 'Woman', 'Men', 'Serious', 'draft'),
  ('c4444444-4444-4444-8444-444444444444', 'RejectedPhoto', 28, 'KE', 'Woman', 'Men', 'Serious', 'draft'),
  ('c5555555-5555-4555-8555-555555555555', 'Deleted', 28, 'KE', 'Woman', 'Men', 'Serious', 'draft'),
  ('c6666666-6666-4666-8666-666666666666', 'Banned', 28, 'KE', 'Woman', 'Men', 'Serious', 'draft'),
  ('c7777777-7777-4777-8777-777777777777', 'Restricted', 28, 'KE', 'Woman', 'Men', 'Serious', 'restricted'),
  ('c8888888-8888-4888-8888-888888888888', 'Underage', 17, 'KE', 'Woman', 'Men', 'Serious', 'draft')
on conflict do nothing;

insert into public.profile_private (user_id, date_of_birth) values
  ('c1111111-1111-4111-8111-111111111111', current_date - interval '28 years'),
  ('c2222222-2222-4222-8222-222222222222', current_date - interval '28 years'),
  ('c3333333-3333-4333-8333-333333333333', current_date - interval '28 years'),
  ('c4444444-4444-4444-8444-444444444444', current_date - interval '28 years'),
  ('c5555555-5555-4555-8555-555555555555', current_date - interval '28 years'),
  ('c6666666-6666-4666-8666-666666666666', current_date - interval '28 years'),
  ('c7777777-7777-4777-8777-777777777777', current_date - interval '28 years'),
  ('c8888888-8888-4888-8888-888888888888', current_date - interval '17 years')
on conflict do nothing;

insert into public.profile_photos (user_id, moderation_status) values
  ('c1111111-1111-4111-8111-111111111111', 'approved'),
  ('c2222222-2222-4222-8222-222222222222', 'approved'),
  ('c3333333-3333-4333-8333-333333333333', 'pending'),
  ('c4444444-4444-4444-8444-444444444444', 'rejected'),
  ('c5555555-5555-4555-8555-555555555555', 'approved'),
  ('c6666666-6666-4666-8666-666666666666', 'approved'),
  ('c7777777-7777-4777-8777-777777777777', 'approved'),
  ('c8888888-8888-4888-8888-888888888888', 'approved')
on conflict do nothing;

insert into public.member_personality_answers (user_id, answers) values
  ('c1111111-1111-4111-8111-111111111111', '{"communication":"direct","weekend":"home","conflict":"talk","values":"honesty","affection":"words","pace":"slow"}'::jsonb),
  ('c2222222-2222-4222-8222-222222222222', '{"communication":"direct","weekend":"home","conflict":"talk","values":"honesty","affection":"words","pace":"slow"}'::jsonb),
  ('c3333333-3333-4333-8333-333333333333', '{"communication":"direct","weekend":"home","conflict":"talk","values":"honesty","affection":"words","pace":"slow"}'::jsonb),
  ('c4444444-4444-4444-8444-444444444444', '{"communication":"direct","weekend":"home","conflict":"talk","values":"honesty","affection":"words","pace":"slow"}'::jsonb),
  ('c5555555-5555-4555-8555-555555555555', '{"communication":"direct","weekend":"home","conflict":"talk","values":"honesty","affection":"words","pace":"slow"}'::jsonb),
  ('c6666666-6666-4666-8666-666666666666', '{"communication":"direct","weekend":"home","conflict":"talk","values":"honesty","affection":"words","pace":"slow"}'::jsonb),
  ('c7777777-7777-4777-8777-777777777777', '{"communication":"direct","weekend":"home","conflict":"talk","values":"honesty","affection":"words","pace":"slow"}'::jsonb),
  ('c8888888-8888-4888-8888-888888888888', '{"communication":"direct","weekend":"home","conflict":"talk","values":"honesty","affection":"words","pace":"slow"}'::jsonb)
on conflict do nothing;

do $$
declare
  v_status text;
  v_count int;
begin
  -- 1. Eligible + approved photo publishes automatically
  perform set_config('request.jwt.claim.sub', 'c1111111-1111-4111-8111-111111111111', false);
  v_status := public.joyheart_submit_profile_for_review();
  if v_status <> 'published' then
    raise exception 'eligible member not auto-published, got %', v_status;
  end if;
  if not exists (select 1 from public.profiles where user_id = 'c1111111-1111-4111-8111-111111111111' and publication_status = 'published') then
    raise exception 'eligible profile status not published';
  end if;

  -- 2. Exactly one auto_published audit with system reviewer
  select count(*) into v_count from public.profile_publication_reviews
  where profile_user_id = 'c1111111-1111-4111-8111-111111111111'
    and result = 'auto_published'
    and reviewer_id = '00000000-0000-4000-8000-000000000001';
  if v_count <> 1 then
    raise exception 'expected exactly one system auto_published audit, got %', v_count;
  end if;

  -- 3. Repeated submission does not create another audit
  v_status := public.joyheart_submit_profile_for_review();
  select count(*) into v_count from public.profile_publication_reviews
  where profile_user_id = 'c1111111-1111-4111-8111-111111111111' and result = 'auto_published';
  if v_count <> 1 then
    raise exception 'duplicate auto_published audit after repeated submission';
  end if;

  -- 4. Pending photo returns photo_pending and stays unpublished
  perform set_config('request.jwt.claim.sub', 'c3333333-3333-4333-8333-333333333333', false);
  v_status := public.joyheart_submit_profile_for_review();
  if v_status <> 'photo_pending' then
    raise exception 'pending photo did not return photo_pending, got %', v_status;
  end if;
  if exists (select 1 from public.profiles where user_id = 'c3333333-3333-4333-8333-333333333333' and publication_status = 'published') then
    raise exception 'pending photo profile was published';
  end if;

  -- 5. Rejected photo cannot publish
  perform set_config('request.jwt.claim.sub', 'c4444444-4444-4444-8444-444444444444', false);
  v_status := public.joyheart_submit_profile_for_review();
  if v_status = 'published' then
    raise exception 'rejected photo was published';
  end if;

  -- 6. Unverified cannot submit
  perform set_config('request.jwt.claim.sub', 'c2222222-2222-4222-8222-222222222222', false);
  begin
    perform public.joyheart_submit_profile_for_review();
    raise exception 'unverified account allowed';
  exception when insufficient_privilege then null;
  end;

  -- 7. Deleted cannot submit
  perform set_config('request.jwt.claim.sub', 'c5555555-5555-4555-8555-555555555555', false);
  begin
    perform public.joyheart_submit_profile_for_review();
    raise exception 'deleted account allowed';
  exception when insufficient_privilege then null;
  end;

  -- 8. Banned cannot submit
  perform set_config('request.jwt.claim.sub', 'c6666666-6666-4666-8666-666666666666', false);
  begin
    perform public.joyheart_submit_profile_for_review();
    raise exception 'banned account allowed';
  exception when insufficient_privilege then null;
  end;

  -- 9. Restricted cannot submit
  perform set_config('request.jwt.claim.sub', 'c7777777-7777-4777-8777-777777777777', false);
  begin
    perform public.joyheart_submit_profile_for_review();
    raise exception 'restricted account allowed';
  exception when insufficient_privilege then null;
  end;

  -- 10. Underage cannot publish
  perform set_config('request.jwt.claim.sub', 'c8888888-8888-4888-8888-888888888888', false);
  v_status := public.joyheart_submit_profile_for_review();
  if v_status = 'published' then
    raise exception 'underage account published';
  end if;

  -- 11. Ordinary member cannot call staff publish
  perform set_config('request.jwt.claim.sub', 'c1111111-1111-4111-8111-111111111111', false);
  begin
    perform public.joyheart_publish_member_profile('c2222222-2222-4222-8222-222222222222');
    raise exception 'member called staff publish';
  exception when insufficient_privilege then null;
  end;

  -- 12. Ordinary member cannot insert audit records
  begin
    insert into public.profile_publication_reviews (profile_user_id, reviewer_id, result)
    values ('c1111111-1111-4111-8111-111111111111', 'c1111111-1111-4111-8111-111111111111', 'auto_published');
    raise exception 'member inserted audit record';
  exception when insufficient_privilege or check_violation then null;
  end;

  -- 13. System reviewer UUID is not a real user
  if exists (select 1 from auth.users where id = '00000000-0000-4000-8000-000000000001') then
    raise exception 'system reviewer UUID collides with a real user';
  end if;
end $$;
