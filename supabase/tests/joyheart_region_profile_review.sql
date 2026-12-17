-- Runs only against the isolated CI database after the reviewed migration.
-- It never connects to production and never turns Discovery on outside this database.
\set ON_ERROR_STOP on

select not private.joyheart_discovery_is_open() as discovery_starts_closed \gset
\if :discovery_starts_closed
\else
  \echo 'The migration enabled Discovery. That is not allowed.'
  \quit 1
\endif

insert into auth.users(id, email_confirmed_at, deleted_at, banned_until) values
  ('11111111-1111-4111-8111-111111111111', now(), null, null),
  ('22222222-2222-4222-8222-222222222222', null, null, null),
  ('33333333-3333-4333-8333-333333333333', now(), now(), null),
  ('44444444-4444-4444-8444-444444444444', now(), null, now() + interval '1 day');

insert into public.profiles(
  user_id, display_name, age, country, city, bio, interests, relationship_intention,
  seeking, gender, publication_status
) values
  ('11111111-1111-4111-8111-111111111111', 'Amina', 29, 'KE', 'Nairobi', 'Hello', '{reading}', 'Serious relationship', 'Men', 'Woman', 'draft'),
  ('22222222-2222-4222-8222-222222222222', 'No Mail', 29, 'KE', 'Nairobi', 'Hello', '{reading}', 'Serious relationship', 'Men', 'Woman', 'draft'),
  ('33333333-3333-4333-8333-333333333333', 'Deleted', 29, 'KE', 'Nairobi', 'Hello', '{reading}', 'Serious relationship', 'Men', 'Woman', 'draft'),
  ('44444444-4444-4444-8444-444444444444', 'Banned', 29, 'KE', 'Nairobi', 'Hello', '{reading}', 'Serious relationship', 'Men', 'Woman', 'draft');

insert into public.profile_private(user_id, date_of_birth) values
  ('11111111-1111-4111-8111-111111111111', current_date - interval '29 years'),
  ('22222222-2222-4222-8222-222222222222', current_date - interval '29 years'),
  ('33333333-3333-4333-8333-333333333333', current_date - interval '29 years'),
  ('44444444-4444-4444-8444-444444444444', current_date - interval '29 years');

insert into public.profile_photos(user_id, moderation_status) values
  ('11111111-1111-4111-8111-111111111111', 'pending'),
  ('22222222-2222-4222-8222-222222222222', 'pending'),
  ('33333333-3333-4333-8333-333333333333', 'pending'),
  ('44444444-4444-4444-8444-444444444444', 'pending');

insert into public.member_personality_answers(user_id, answers)
select id, '{"communication":"A thoughtful conversation","weekend":"Quiet time and recharging","conflict":"Talk it through calmly","values":"Trust and honesty","affection":"Words and encouragement","pace":"Slow and intentional"}'::jsonb
from (values
  ('11111111-1111-4111-8111-111111111111'::uuid),
  ('22222222-2222-4222-8222-222222222222'::uuid),
  ('33333333-3333-4333-8333-333333333333'::uuid),
  ('44444444-4444-4444-8444-444444444444'::uuid)
) as member(id);

do $$
declare
  v_status text;
begin
  perform set_config('request.jwt.claim.sub', '22222222-2222-4222-8222-222222222222', false);
  begin
    perform public.joyheart_submit_profile_for_review();
    raise exception 'unconfirmed email was accepted';
  exception when insufficient_privilege then
    if position('active account' in sqlerrm) = 0 then raise; end if;
  end;
  perform set_config('request.jwt.claim.sub', '33333333-3333-4333-8333-333333333333', false);
  begin
    perform public.joyheart_submit_profile_for_review();
    raise exception 'deleted account was accepted';
  exception when insufficient_privilege then null;
  end;
  perform set_config('request.jwt.claim.sub', '44444444-4444-4444-8444-444444444444', false);
  begin
    perform public.joyheart_submit_profile_for_review();
    raise exception 'banned account was accepted';
  exception when insufficient_privilege then null;
  end;
  if exists (
    select 1 from public.profiles
    where user_id in (
      '22222222-2222-4222-8222-222222222222',
      '33333333-3333-4333-8333-333333333333',
      '44444444-4444-4444-8444-444444444444'
    ) and publication_status <> 'draft'
  ) then
    raise exception 'a rejected account left draft status';
  end if;

  perform set_config('request.jwt.claim.sub', '11111111-1111-4111-8111-111111111111', false);
  v_status := public.joyheart_submit_profile_for_review();
  if v_status <> 'pending_review' then
    raise exception 'expected pending_review, got %', v_status;
  end if;
  if exists (
    select 1 from public.profiles
    where user_id = '11111111-1111-4111-8111-111111111111'
      and (publication_status <> 'pending_review' or is_visible)
  ) then
    raise exception 'submission published the profile or made it visible';
  end if;
  v_status := public.joyheart_submit_profile_for_review();
  if v_status <> 'pending_review' then
    raise exception 'repeat submission changed status to %', v_status;
  end if;
end $$;

set role authenticated;
select set_config('request.jwt.claim.sub', '11111111-1111-4111-8111-111111111111', false);
do $$
begin
  update public.profiles set publication_status = 'published'
  where user_id = '11111111-1111-4111-8111-111111111111';
  raise exception 'authenticated member published their own profile';
exception when insufficient_privilege then null;
end $$;
reset role;

do $$
declare
  i integer;
  v_id uuid;
  v_actor uuid := '55555555-5555-4555-8555-555555555555';
  v_ke uuid := '66666666-6666-4666-8666-666666666666';
  v_count integer;
  v_name text;
begin
  insert into auth.users(id, email_confirmed_at) values (v_actor, now());
  insert into public.profiles(
    user_id, display_name, age, country, region, city, bio, interests, relationship_intention,
    seeking, gender, publication_status
  ) values (
    v_actor, 'Actor', 32, 'US', 'California', 'Los Angeles', 'Bio',
    array['reading','music','travel'], 'Serious relationship', 'Women', 'Man', 'published'
  );
  insert into public.profile_private(user_id, date_of_birth) values (v_actor, current_date - interval '32 years');
  insert into public.profile_photos(user_id, moderation_status) values (v_actor, 'approved');
  insert into public.member_discovery_preferences(
    user_id, preferred_age_min, preferred_age_max, preferred_countries, discovery_enabled
  ) values (v_actor, 25, 40, '{}', true);

  for i in 1..23 loop
    v_id := ('00000000-0000-4000-8000-' || lpad(i::text, 12, '0'))::uuid;
    insert into auth.users(id, email_confirmed_at) values (v_id, now());
    insert into public.profiles(
      user_id, display_name, age, country, region, city, bio, interests, relationship_intention,
      seeking, gender, publication_status
    ) values (
      v_id, 'US ' || i, 30, 'US', 'California', 'Los Angeles', 'Bio',
      array['reading','music','travel'], 'Serious relationship', 'Men', 'Woman', 'published'
    );
    insert into public.profile_private(user_id, date_of_birth) values (v_id, current_date - interval '30 years');
    insert into public.profile_photos(user_id, moderation_status) values (v_id, 'approved');
    insert into public.member_discovery_preferences(
      user_id, preferred_age_min, preferred_age_max, preferred_countries, discovery_enabled
    ) values (v_id, 18, 120, '{}', true);
  end loop;

  insert into auth.users(id, email_confirmed_at) values (v_ke, now());
  insert into public.profiles(
    user_id, display_name, age, country, region, city, bio, interests, relationship_intention,
    seeking, gender, publication_status
  ) values (
    v_ke, 'Amina Kisii', 29, 'KE', 'Kisii', 'Kisii', null, '{}', 'Friendship first', 'Men', 'Woman', 'published'
  );
  insert into public.profile_private(user_id, date_of_birth) values (v_ke, current_date - interval '29 years');
  insert into public.profile_photos(user_id, moderation_status) values (v_ke, 'approved');
  insert into public.member_discovery_preferences(
    user_id, preferred_age_min, preferred_age_max, preferred_countries, discovery_enabled
  ) values (v_ke, 18, 120, array['United States'], true);

  insert into auth.users(id, email_confirmed_at) values ('77777777-7777-4777-8777-777777777777', now());
  insert into public.profiles(
    user_id, display_name, age, country, region, city, interests, relationship_intention,
    seeking, gender, publication_status
  ) values (
    '77777777-7777-4777-8777-777777777777', 'Too young', 19, 'US', 'California', 'Los Angeles',
    array['reading','music','travel'], 'Serious relationship', 'Men', 'Woman', 'published'
  );
  insert into public.profile_private values ('77777777-7777-4777-8777-777777777777', current_date - interval '19 years');
  insert into public.profile_photos values ('77777777-7777-4777-8777-777777777777', 'approved');
  insert into public.member_discovery_preferences values ('77777777-7777-4777-8777-777777777777', 18, 120, '{}', '{}', '{}', true);

  insert into auth.users(id, email_confirmed_at) values ('88888888-8888-4888-8888-888888888888', now());
  insert into public.profiles(
    user_id, display_name, age, country, region, city, interests, relationship_intention,
    seeking, gender, publication_status
  ) values (
    '88888888-8888-4888-8888-888888888888', 'Wrong gender', 30, 'US', 'California', 'Los Angeles',
    array['reading','music','travel'], 'Serious relationship', 'Women', 'Man', 'published'
  );
  insert into public.profile_private values ('88888888-8888-4888-8888-888888888888', current_date - interval '30 years');
  insert into public.profile_photos values ('88888888-8888-4888-8888-888888888888', 'approved');
  insert into public.member_discovery_preferences values ('88888888-8888-4888-8888-888888888888', 18, 120, '{}', '{}', '{}', true);

  perform set_config('request.jwt.claim.sub', v_actor::text, false);
  select count(*) into v_count from public.joyheart_discover_candidates(20, '', '', '');
  if v_count <> 0 then
    raise exception 'closed launch returned % rows', v_count;
  end if;

  update private.joyheart_feature_flags set enabled = true where flag_key = 'member_discovery';

  if private.joyheart_country_code('United Kingdom') is distinct from 'GB' then
    raise exception 'United Kingdom resolved to %', private.joyheart_country_code('United Kingdom');
  end if;
  if private.joyheart_country_code('UK') is distinct from 'GB' then
    raise exception 'UK resolved to %', private.joyheart_country_code('UK');
  end if;
  if private.joyheart_country_code('United States') is distinct from 'US' then
    raise exception 'United States resolved to %', private.joyheart_country_code('United States');
  end if;
  if private.joyheart_country_code('USA') is distinct from 'US' then
    raise exception 'USA resolved to %', private.joyheart_country_code('USA');
  end if;
  if private.joyheart_country_code('United Kingdom of Great Britain and Northern Ireland') is distinct from 'GB'
     or private.joyheart_country_code('United States of America') is distinct from 'US'
     or private.joyheart_country_code('Kenya') is distinct from 'KE'
     or private.joyheart_country_code('KE') is distinct from 'KE'
     or private.joyheart_country_code('Uganda') is distinct from 'UG' then
    raise exception 'official names or ISO codes did not resolve';
  end if;

  update public.member_discovery_preferences set preferred_countries = array['UK'] where user_id = v_actor;
  update public.member_discovery_preferences set preferred_countries = array['United Kingdom'] where user_id = v_ke;
  update public.profiles set country = 'GB' where user_id = v_actor;
  update public.profiles set country = 'GB' where user_id = v_ke;
  if not private.joyheart_can_discover_pair(v_actor, v_ke) then
    raise exception 'mutual UK and United Kingdom preferences did not match GB';
  end if;
  update public.profiles set country = 'US' where user_id = v_ke;
  if private.joyheart_can_discover_pair(v_actor, v_ke) then
    raise exception 'a United Kingdom preference incorrectly matched a US profile';
  end if;

  update public.member_discovery_preferences set preferred_countries = array['USA'] where user_id = v_actor;
  update public.member_discovery_preferences set preferred_countries = array['United States'] where user_id = v_ke;
  update public.profiles set country = 'US' where user_id = v_actor;
  update public.profiles set country = 'US' where user_id = v_ke;
  if not private.joyheart_can_discover_pair(v_actor, v_ke) then
    raise exception 'mutual USA and United States preferences did not match US';
  end if;
  update public.profiles set country = 'GB' where user_id = v_ke;
  if private.joyheart_can_discover_pair(v_actor, v_ke) then
    raise exception 'a United States preference incorrectly matched a GB profile';
  end if;

  update public.member_discovery_preferences set preferred_countries = array['Kenya'] where user_id = v_actor;
  update public.member_discovery_preferences set preferred_countries = array['United States'] where user_id = v_ke;
  update public.profiles set country = 'US' where user_id = v_actor;
  update public.profiles set country = 'KE' where user_id = v_ke;
  if not private.joyheart_can_discover_pair(v_actor, v_ke) then
    raise exception 'saved preference Kenya did not match profile KE';
  end if;

  update public.profiles set country = 'US', region = 'California', city = 'Los Angeles' where user_id = v_actor;
  update public.profiles set country = 'KE', region = 'Kisii', city = 'Kisii' where user_id = v_ke;
  update public.member_discovery_preferences
    set preferred_countries = '{}'
  where user_id in (v_actor, v_ke);

  select count(*) into v_count from public.joyheart_discover_candidates(20, '', '', '') page
  where page.candidate_id = v_ke;
  if v_count <> 0 then
    raise exception 'the lower-ranked Kisii profile was already inside the first 20';
  end if;
  select count(*), min(display_name) into v_count, v_name
  from public.joyheart_discover_candidates(20, 'Kenya', 'Kisii', 'Kisii');
  if v_count <> 1 or v_name <> 'Amina Kisii' then
    raise exception 'location filter before the cap returned % rows named %', v_count, v_name;
  end if;
  select count(*) into v_count from public.joyheart_discover_candidates(20, 'United States', '', '');
  if v_count <> 20 or exists (
    select 1 from public.joyheart_discover_candidates(20, 'United States', '', '') page where page.country <> 'US'
  ) then
    raise exception 'United States filter did not stay inside the capped US page';
  end if;
  select count(*) into v_count from public.joyheart_discover_candidates(20, '', '', '');
  if v_count <> 20 then
    raise exception 'empty location filters were not worldwide, count %', v_count;
  end if;

  insert into public.profile_blocks(blocker_id, blocked_id) values (v_actor, v_ke);
  select count(*) into v_count from public.joyheart_discover_candidates(20, 'Kenya', '', '');
  if v_count <> 0 then
    raise exception 'a block was ignored';
  end if;
  delete from public.profile_blocks where blocker_id = v_actor and blocked_id = v_ke;

  insert into public.profile_interactions(actor_id, target_id, action)
  values (v_actor, '00000000-0000-4000-8000-000000000001', 'pass');
  if exists (
    select 1 from public.joyheart_discover_candidates(20, 'United States', '', '') page
    where page.candidate_id = '00000000-0000-4000-8000-000000000001'
  ) then
    raise exception 'a pass was ignored';
  end if;

  if exists (
    select 1 from public.joyheart_discover_candidates(30, '', '', '') page
    where page.candidate_id in ('77777777-7777-4777-8777-777777777777', '88888888-8888-4888-8888-888888888888')
  ) then
    raise exception 'age or gender protection was bypassed';
  end if;
end $$;

update private.joyheart_feature_flags set enabled = false where flag_key = 'member_discovery';
select input, private.joyheart_country_code(input) as resolved
from (values
  ('United Kingdom'),
  ('UK'),
  ('United States'),
  ('USA'),
  ('GB'),
  ('US'),
  ('Kenya'),
  ('KE')
) as sample(input);
select not private.joyheart_discovery_is_open() as discovery_ends_closed \gset
\if :discovery_ends_closed
\else
  \quit 1
\endif
