-- Comprehensive security tests for automatic profile publication.
-- Assumes prior migrations have been applied. Run with ON_ERROR_STOP.
\set ON_ERROR_STOP on

-- Fixture setup for edge cases
insert into auth.users(id, email_confirmed_at, deleted_at, banned_until) values
  ('b1111111-1111-4111-8111-111111111111', now(), null, null),          -- underage
  ('b2222222-2222-4222-8222-222222222222', now(), null, null),          -- missing fields
  ('b3333333-3333-4333-8333-333333333333', now(), null, null),          -- missing answers
  ('b4444444-4444-4444-8444-444444444444', now(), null, null),          -- numeric answer
  ('b5555555-5555-4555-8555-555555555555', now(), now(), null),         -- deleted
  ('b6666666-6666-4666-8666-666666666666', now(), null, now() + interval '1 day') -- banned
on conflict do nothing;

insert into public.profiles (user_id, display_name, age, country, gender, seeking, relationship_intention, publication_status)
values
  ('b1111111-1111-4111-8111-111111111111', 'Underage', 17, 'KE', 'Woman', 'Men', 'Serious', 'draft'),
  ('b2222222-2222-4222-8222-222222222222', 'X', 28, 'KE', 'Woman', 'Men', 'Serious', 'draft'), -- short name
  ('b3333333-3333-4333-8333-333333333333', 'MissingAns', 28, 'KE', 'Woman', 'Men', 'Serious', 'draft'),
  ('b4444444-4444-4444-8444-444444444444', 'NumericAns', 28, 'KE', 'Woman', 'Men', 'Serious', 'draft'),
  ('b5555555-5555-4555-8555-555555555555', 'Deleted', 28, 'KE', 'Woman', 'Men', 'Serious', 'draft'),
  ('b6666666-6666-4666-8666-666666666666', 'Banned', 28, 'KE', 'Woman', 'Men', 'Serious', 'draft')
on conflict do nothing;

insert into public.profile_private (user_id, date_of_birth) values
  ('b1111111-1111-4111-8111-111111111111', current_date - interval '17 years'),
  ('b2222222-2222-4222-8222-222222222222', current_date - interval '28 years'),
  ('b3333333-3333-4333-8333-333333333333', current_date - interval '28 years'),
  ('b4444444-4444-4444-8444-444444444444', current_date - interval '28 years'),
  ('b5555555-5555-4555-8555-555555555555', current_date - interval '28 years'),
  ('b6666666-6666-4666-8666-666666666666', current_date - interval '28 years')
on conflict do nothing;

insert into public.profile_photos (user_id, moderation_status) values
  ('b1111111-1111-4111-8111-111111111111', 'approved'),
  ('b2222222-2222-4222-8222-222222222222', 'approved'),
  ('b3333333-3333-4333-8333-333333333333', 'approved'),
  ('b4444444-4444-4444-8444-444444444444', 'approved'),
  ('b5555555-5555-4555-8555-555555555555', 'approved'),
  ('b6666666-6666-4666-8666-666666666666', 'approved')
on conflict do nothing;

insert into public.member_personality_answers (user_id, answers) values
  ('b1111111-1111-4111-8111-111111111111', '{"communication":"direct","weekend":"home","conflict":"talk","values":"honesty","affection":"words","pace":"slow"}'::jsonb),
  ('b2222222-2222-4222-8222-222222222222', '{"communication":"direct","weekend":"home","conflict":"talk","values":"honesty","affection":"words","pace":"slow"}'::jsonb),
  ('b3333333-3333-4333-8333-333333333333', '{"weekend":"home","conflict":"talk","values":"honesty","affection":"words","pace":"slow"}'::jsonb), -- missing communication
  ('b4444444-4444-4444-8444-444444444444', '{"communication":1,"weekend":"home","conflict":"talk","values":"honesty","affection":"words","pace":"slow"}'::jsonb), -- numeric
  ('b5555555-5555-4555-8555-555555555555', '{"communication":"direct","weekend":"home","conflict":"talk","values":"honesty","affection":"words","pace":"slow"}'::jsonb),
  ('b6666666-6666-4666-8666-666666666666', '{"communication":"direct","weekend":"home","conflict":"talk","values":"honesty","affection":"words","pace":"slow"}'::jsonb)
on conflict do nothing;

do $$
declare
  v_status text;
begin
  -- Underage remains not ready / not published
  perform set_config('request.jwt.claim.sub', 'b1111111-1111-4111-8111-111111111111', false);
  v_status := public.joyheart_submit_profile_for_review();
  if v_status = 'published' then raise exception 'underage auto-published'; end if;
  if exists (select 1 from public.profiles where user_id = 'b1111111-1111-4111-8111-111111111111' and publication_status = 'published') then
    raise exception 'underage status published';
  end if;

  -- Missing fields returns not_ready and stays draft
  perform set_config('request.jwt.claim.sub', 'b2222222-2222-4222-8222-222222222222', false);
  v_status := public.joyheart_submit_profile_for_review();
  if v_status <> 'not_ready' then raise exception 'missing fields did not return not_ready, got %', v_status; end if;
  if exists (select 1 from public.profiles where user_id = 'b2222222-2222-4222-8222-222222222222' and publication_status <> 'draft') then
    raise exception 'incomplete profile left draft';
  end if;

  -- Missing answer key returns not_ready
  perform set_config('request.jwt.claim.sub', 'b3333333-3333-4333-8333-333333333333', false);
  v_status := public.joyheart_submit_profile_for_review();
  if v_status <> 'not_ready' then raise exception 'missing answer did not return not_ready'; end if;

  -- Numeric answer returns not_ready
  perform set_config('request.jwt.claim.sub', 'b4444444-4444-4444-8444-444444444444', false);
  v_status := public.joyheart_submit_profile_for_review();
  if v_status <> 'not_ready' then raise exception 'numeric answer did not return not_ready'; end if;

  -- Deleted account rejected
  perform set_config('request.jwt.claim.sub', 'b5555555-5555-4555-8555-555555555555', false);
  begin
    perform public.joyheart_submit_profile_for_review();
    raise exception 'deleted account allowed';
  exception when insufficient_privilege then null;
  end;

  -- Banned account rejected
  perform set_config('request.jwt.claim.sub', 'b6666666-6666-4666-8666-666666666666', false);
  begin
    perform public.joyheart_submit_profile_for_review();
    raise exception 'banned account allowed';
  exception when insufficient_privilege then null;
  end;
end $$;
