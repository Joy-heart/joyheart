-- Security tests for automatic profile publication.
-- Run against a fresh database after all prior migrations.
\set ON_ERROR_STOP on

-- System reviewer constant
\set system_reviewer '00000000-0000-4000-8000-000000000001'

-- Clean test users
delete from public.profile_publication_reviews where profile_user_id in (
  'a1111111-1111-4111-8111-111111111111',
  'a2222222-2222-4222-8222-222222222222'
);

insert into auth.users(id, email_confirmed_at, deleted_at, banned_until) values
  ('a1111111-1111-4111-8111-111111111111', now(), null, null),   -- eligible
  ('a2222222-2222-4222-8222-222222222222', null, null, null),    -- unverified email
  ('a3333333-3333-4333-8333-333333333333', now(), null, null),   -- underage
  ('a4444444-4444-4444-8444-444444444444', now(), null, null),   -- pending photo
  ('a5555555-5555-4555-8555-555555555555', now(), null, null),   -- rejected photo
  ('a6666666-6666-4666-8666-666666666666', now(), now(), null),  -- deleted
  ('a7777777-7777-4777-8777-777777777777', now(), null, now() + interval '1 day'), -- banned
  ('a8888888-8888-4888-8888-888888888888', now(), null, null)    -- restricted
on conflict do nothing;

insert into public.profiles (user_id, display_name, age, country, gender, seeking, relationship_intention, publication_status)
values
  ('a1111111-1111-4111-8111-111111111111', 'Eligible', 28, 'KE', 'Woman', 'Men', 'Serious', 'draft'),
  ('a2222222-2222-4222-8222-222222222222', 'Unverified', 28, 'KE', 'Woman', 'Men', 'Serious', 'draft'),
  ('a3333333-3333-4333-8333-333333333333', 'Underage', 17, 'KE', 'Woman', 'Men', 'Serious', 'draft'),
  ('a4444444-4444-4444-8444-444444444444', 'PendingPhoto', 28, 'KE', 'Woman', 'Men', 'Serious', 'draft'),
  ('a5555555-5555-4555-8555-555555555555', 'RejectedPhoto', 28, 'KE', 'Woman', 'Men', 'Serious', 'draft'),
  ('a6666666-6666-4666-8666-666666666666', 'Deleted', 28, 'KE', 'Woman', 'Men', 'Serious', 'draft'),
  ('a7777777-7777-4777-8777-777777777777', 'Banned', 28, 'KE', 'Woman', 'Men', 'Serious', 'draft'),
  ('a8888888-8888-4888-8888-888888888888', 'Restricted', 28, 'KE', 'Woman', 'Men', 'Serious', 'restricted')
on conflict do nothing;

insert into public.profile_private (user_id, date_of_birth) values
  ('a1111111-1111-4111-8111-111111111111', current_date - interval '28 years'),
  ('a2222222-2222-4222-8222-222222222222', current_date - interval '28 years'),
  ('a3333333-3333-4333-8333-333333333333', current_date - interval '17 years'),
  ('a4444444-4444-4444-8444-444444444444', current_date - interval '28 years'),
  ('a5555555-5555-4555-8555-555555555555', current_date - interval '28 years'),
  ('a6666666-6666-4666-8666-666666666666', current_date - interval '28 years'),
  ('a7777777-7777-4777-8777-777777777777', current_date - interval '28 years'),
  ('a8888888-8888-4888-8888-888888888888', current_date - interval '28 years')
on conflict do nothing;

insert into public.profile_photos (user_id, moderation_status) values
  ('a1111111-1111-4111-8111-111111111111', 'approved'),
  ('a2222222-2222-4222-8222-222222222222', 'approved'),
  ('a3333333-3333-4333-8333-333333333333', 'approved'),
  ('a4444444-4444-4444-8444-444444444444', 'pending'),
  ('a5555555-5555-4555-8555-555555555555', 'rejected'),
  ('a6666666-6666-4666-8666-666666666666', 'approved'),
  ('a7777777-7777-4777-8777-777777777777', 'approved'),
  ('a8888888-8888-4888-8888-888888888888', 'approved')
on conflict do nothing;

insert into public.member_personality_answers (user_id, answers) values
  ('a1111111-1111-4111-8111-111111111111', '{"communication":"direct","weekend":"home","conflict":"talk","values":"honesty","affection":"words","pace":"slow"}'::jsonb),
  ('a2222222-2222-4222-8222-222222222222', '{"communication":"direct","weekend":"home","conflict":"talk","values":"honesty","affection":"words","pace":"slow"}'::jsonb),
  ('a3333333-3333-4333-8333-333333333333', '{"communication":"direct","weekend":"home","conflict":"talk","values":"honesty","affection":"words","pace":"slow"}'::jsonb),
  ('a4444444-4444-4444-8444-444444444444', '{"communication":"direct","weekend":"home","conflict":"talk","values":"honesty","affection":"words","pace":"slow"}'::jsonb),
  ('a5555555-5555-4555-8555-555555555555', '{"communication":"direct","weekend":"home","conflict":"talk","values":"honesty","affection":"words","pace":"slow"}'::jsonb),
  ('a6666666-6666-4666-8666-666666666666', '{"communication":"direct","weekend":"home","conflict":"talk","values":"honesty","affection":"words","pace":"slow"}'::jsonb),
  ('a7777777-7777-4777-8777-777777777777', '{"communication":"direct","weekend":"home","conflict":"talk","values":"honesty","affection":"words","pace":"slow"}'::jsonb),
  ('a8888888-8888-4888-8888-888888888888', '{"communication":"direct","weekend":"home","conflict":"talk","values":"honesty","affection":"words","pace":"slow"}'::jsonb)
on conflict do nothing;

do $$
declare
  v_status text;
  v_count int;
begin
  -- 1. Successful automatic publication
  perform set_config('request.jwt.claim.sub', 'a1111111-1111-4111-8111-111111111111', false);
  v_status := public.joyheart_submit_profile_for_review();
  if v_status <> 'published' then
    raise exception 'eligible member was not auto-published, got %', v_status;
  end if;
  if not exists (select 1 from public.profiles where user_id = 'a1111111-1111-4111-8111-111111111111' and publication_status = 'published') then
    raise exception 'profile status not set to published';
  end if;
  if not exists (select 1 from public.profile_publication_reviews where profile_user_id = 'a1111111-1111-4111-8111-111111111111' and result = 'auto_published' and reviewer_id = '00000000-0000-4000-8000-000000000001') then
    raise exception 'missing system auto_published audit record';
  end if;

  -- 2. Repeated submission does not create duplicate audit
  v_status := public.joyheart_submit_profile_for_review();
  select count(*) into v_count from public.profile_publication_reviews where profile_user_id = 'a1111111-1111-4111-8111-111111111111' and result = 'auto_published';
  if v_count <> 1 then
    raise exception 'duplicate auto_published audit records created';
  end if;

  -- 3. Unverified email cannot publish
  perform set_config('request.jwt.claim.sub', 'a2222222-2222-4222-8222-222222222222', false);
  begin
    perform public.joyheart_submit_profile_for_review();
    raise exception 'unverified email was allowed to submit';
  exception when insufficient_privilege then
    null;
  end;
  if exists (select 1 from public.profiles where user_id = 'a2222222-2222-4222-8222-222222222222' and publication_status = 'published') then
    raise exception 'unverified profile was published';
  end if;

  -- 4. Pending photo cannot auto-publish
  perform set_config('request.jwt.claim.sub', 'a4444444-4444-4444-8444-444444444444', false);
  v_status := public.joyheart_submit_profile_for_review();
  if v_status = 'published' then
    raise exception 'pending photo profile was auto-published';
  end if;
  if exists (select 1 from public.profiles where user_id = 'a4444444-4444-4444-8444-444444444444' and publication_status = 'published') then
    raise exception 'pending photo profile status became published';
  end if;

  -- 5. Rejected photo cannot auto-publish
  perform set_config('request.jwt.claim.sub', 'a5555555-5555-4555-8555-555555555555', false);
  v_status := public.joyheart_submit_profile_for_review();
  if v_status = 'published' then
    raise exception 'rejected photo profile was auto-published';
  end if;

  -- 6. Restricted cannot submit
  perform set_config('request.jwt.claim.sub', 'a8888888-8888-4888-8888-888888888888', false);
  begin
    perform public.joyheart_submit_profile_for_review();
    raise exception 'restricted profile was allowed to submit';
  exception when insufficient_privilege then
    null;
  end;

  -- 7. Member cannot call staff publish function
  perform set_config('request.jwt.claim.sub', 'a1111111-1111-4111-8111-111111111111', false);
  begin
    perform public.joyheart_publish_member_profile('a2222222-2222-4222-8222-222222222222');
    raise exception 'member called staff publish function successfully';
  exception when insufficient_privilege then
    null;
  end;

  -- 8. Members cannot insert audit records directly
  begin
    insert into public.profile_publication_reviews (profile_user_id, reviewer_id, result)
    values ('a1111111-1111-4111-8111-111111111111', 'a1111111-1111-4111-8111-111111111111', 'auto_published');
    raise exception 'member inserted audit record';
  exception when insufficient_privilege or check_violation then
    null;
  end;

end $$;

-- Additional negative cases can be extended here.
