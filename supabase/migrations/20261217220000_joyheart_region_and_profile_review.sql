-- REVIEW ONLY. Do not run against production until approved.
-- Does not enable member_discovery.
-- Does not change RLS row rules, age gates, photo moderation, or blocks.
--
-- Adds an optional broad region and two owner-only RPCs:
--   joyheart_submit_profile_for_review() moves only the caller's complete draft
--   to pending_review. It never publishes. member_discovery is not enabled.
--   joyheart_discovery_launch_open() returns the existing flag, nothing else
--
-- Rollback:
--   drop function if exists public.joyheart_submit_profile_for_review();
--   drop function if exists public.joyheart_discovery_launch_open();
--   Recreate joyheart_discover_candidates from 20261110100000 without region,
--   then: alter table public.profiles drop column if exists region;

alter table public.profiles
  add column if not exists region text;

alter table public.profiles
  drop constraint if exists profiles_region_check;

alter table public.profiles
  add constraint profiles_region_check
  check (region is null or (char_length(btrim(region)) between 1 and 80));

comment on column public.profiles.region is
  'Optional broad region, state or county chosen by the member. Never an address or coordinate.';

grant select (region) on table public.profiles to authenticated;
grant update (region) on table public.profiles to authenticated;

create or replace function public.joyheart_discovery_launch_open()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select private.joyheart_discovery_is_open();
$$;

alter function public.joyheart_discovery_launch_open() owner to postgres;
revoke all on function public.joyheart_discovery_launch_open() from public, anon;
grant execute on function public.joyheart_discovery_launch_open() to authenticated;

comment on function public.joyheart_discovery_launch_open() is
  'Returns only whether the global discovery gate is open. It does not enable the gate or return member data.';

create or replace function public.joyheart_submit_profile_for_review()
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := auth.uid();
  v_status text;
  v_updated integer;
begin
  -- No target argument. auth.uid() is the only profile this function can change.
  if v_actor is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;

  select p.publication_status
    into v_status
  from public.profiles p
  where p.user_id = v_actor
  for update;

  if v_status is null then
    raise exception 'Save your profile details first' using errcode = 'P0001';
  end if;
  -- Already published or already submitted: return the current status.
  -- This function never writes published. Staff publication stays on
  -- joyheart_guard_profile_write, which still rejects publication changes
  -- made as the authenticated role.
  if v_status = 'published' or v_status = 'pending_review' then
    return v_status;
  end if;
  if v_status <> 'draft' then
    raise exception 'This profile cannot be submitted' using errcode = '42501';
  end if;

  if not exists (
    select 1
    from public.profiles p
    join public.profile_private pp on pp.user_id = p.user_id
    where p.user_id = v_actor
      and char_length(btrim(p.display_name)) between 2 and 60
      and char_length(btrim(p.country)) between 2 and 80
      and char_length(btrim(p.gender)) between 1 and 40
      and char_length(btrim(p.seeking)) between 1 and 40
      and char_length(btrim(p.relationship_intention)) between 2 and 80
      and p.age between 18 and 120
      and pp.date_of_birth <= (current_date - interval '18 years')::date
      and pp.date_of_birth > (current_date - interval '121 years')::date
  ) then
    raise exception 'Required profile details are incomplete' using errcode = 'P0001';
  end if;

  -- A qualifying upload is pending or approved. Rejected and removed photos
  -- do not qualify. Pending is not approved and does not make the member
  -- discoverable; joyheart_is_match_eligible still requires approved.
  if not exists (
    select 1
    from public.profile_photos ph
    where ph.user_id = v_actor
      and ph.moderation_status in ('pending', 'approved')
  ) then
    raise exception 'Upload a photo before submitting your profile' using errcode = 'P0001';
  end if;

  if not exists (
    select 1
    from public.member_personality_answers a
    where a.user_id = v_actor
      and pg_catalog.jsonb_typeof(a.answers) = 'object'
      and a.answers ?& array['communication', 'weekend', 'conflict', 'values', 'affection', 'pace']
      and pg_catalog.jsonb_typeof(a.answers -> 'communication') = 'string'
      and pg_catalog.jsonb_typeof(a.answers -> 'weekend') = 'string'
      and pg_catalog.jsonb_typeof(a.answers -> 'conflict') = 'string'
      and pg_catalog.jsonb_typeof(a.answers -> 'values') = 'string'
      and pg_catalog.jsonb_typeof(a.answers -> 'affection') = 'string'
      and pg_catalog.jsonb_typeof(a.answers -> 'pace') = 'string'
      and char_length(btrim(a.answers ->> 'communication')) between 1 and 80
      and char_length(btrim(a.answers ->> 'weekend')) between 1 and 80
      and char_length(btrim(a.answers ->> 'conflict')) between 1 and 80
      and char_length(btrim(a.answers ->> 'values')) between 1 and 80
      and char_length(btrim(a.answers ->> 'affection')) between 1 and 80
      and char_length(btrim(a.answers ->> 'pace')) between 1 and 80
  ) then
    raise exception 'Complete the compatibility questions before submitting' using errcode = 'P0001';
  end if;

  update public.profiles
  set publication_status = 'pending_review',
      updated_at = pg_catalog.now()
  where user_id = v_actor
    and publication_status = 'draft';

  get diagnostics v_updated = row_count;
  if v_updated <> 1 then
    raise exception 'This profile cannot be submitted' using errcode = '42501';
  end if;

  return 'pending_review';
end;
$$;

alter function public.joyheart_submit_profile_for_review() owner to postgres;
revoke all on function public.joyheart_submit_profile_for_review() from public, anon;
grant execute on function public.joyheart_submit_profile_for_review() to authenticated;

comment on function public.joyheart_submit_profile_for_review() is
  'Owner may move only their own complete draft to pending_review. Requires profile fields, an adult private date of birth, a pending or approved photo, and all six compatibility answers. It never publishes a profile. Rejected photos do not qualify.';

-- Return type changes require a drop. Compare with 20261110100000 before replacing.
-- Preserved from that production function, unchanged:
--   auth.uid() required; empty result when private.joyheart_discovery_is_open() is false
--   empty result unless private.joyheart_is_match_eligible(actor) and discovery_enabled
--   actor row filtered by user_id = auth.uid()
--   private.joyheart_can_discover_pair, which still enforces mutual age, country,
--   intention, gender/seeking, blocks, existing interactions, candidate passes,
--   and existing matches, and itself requires the global flag to be open
--   security definer, search_path '', owner postgres
--   execute granted only to authenticated; public and anon revoked
--   public wrapper remains security invoker
-- Not changed: member_discovery stays at its existing value. This migration
-- does not insert or update private.joyheart_feature_flags.
-- Added return column: profiles.region, the member-chosen broad region only.
-- Not returned: date of birth, personality answers, email, storage paths,
-- addresses, or coordinates.
do $deps$
declare
  v_unexpected text;
begin
  select string_agg(pg_catalog.pg_describe_object(d.classid, d.objid, d.objsubid), ', ')
    into v_unexpected
  from pg_catalog.pg_depend d
  join pg_catalog.pg_proc p on p.oid = d.refobjid
  join pg_catalog.pg_namespace n on n.oid = p.pronamespace
  where n.nspname in ('public', 'private')
    and p.proname = 'joyheart_discover_candidates'
    and d.deptype = 'n'
    and d.classid = 'pg_proc'::regclass
    and not exists (
      select 1
      from pg_catalog.pg_proc caller
      where caller.oid = d.objid
        and caller.proname = 'joyheart_discover_candidates'
    );
  if v_unexpected is not null then
    raise exception 'Refusing to replace joyheart_discover_candidates; unexpected dependents: %', v_unexpected;
  end if;
end
$deps$;

-- The public wrapper depends on the private function, so drop the wrapper first.
drop function if exists public.joyheart_discover_candidates(integer);
drop function if exists private.joyheart_discover_candidates(integer);

create or replace function private.joyheart_discover_candidates(p_limit integer default 20)
returns table(candidate_id uuid,display_name text,age smallint,country text,region text,city text,bio text,interests text[],relationship_intention text,compatibility_score integer,compatibility_reasons text[])
language plpgsql stable security definer set search_path = '' as $$
declare v_actor uuid:=auth.uid(); v_limit integer:=least(greatest(coalesce(p_limit,20),1),30);
begin
 if v_actor is null then raise exception 'Authentication required' using errcode='42501'; end if;
 if not private.joyheart_discovery_is_open() then return; end if;
 if not private.joyheart_is_match_eligible(v_actor)
    or not exists(select 1 from public.member_discovery_preferences where user_id=v_actor and discovery_enabled is true) then return; end if;
 return query
 with actor as (
  select p.user_id,p.country,p.relationship_intention,p.interests,pa.answers
  from public.profiles p
  join public.member_discovery_preferences dp on dp.user_id=p.user_id
  left join public.member_personality_answers pa on pa.user_id=p.user_id
  where p.user_id=v_actor and dp.discovery_enabled is true
 ), candidates as (
  select c.user_id,c.display_name,c.age,c.country,c.region,c.city,c.bio,c.interests,c.relationship_intention,
   a.country actor_country,a.relationship_intention actor_intention,
   (select count(*)::int from unnest(coalesce(a.interests,'{}'::text[])) ai
    where exists(select 1 from unnest(coalesce(c.interests,'{}'::text[])) ci where lower(ci)=lower(ai))) shared_interests,
   (select count(*)::int from jsonb_each(coalesce(a.answers,'{}'::jsonb)) aa
    join jsonb_each(coalesce(ca.answers,'{}'::jsonb)) cc on aa.key=cc.key and aa.value=cc.value) shared_answers
  from actor a join public.profiles c on c.user_id<>a.user_id
  join public.member_discovery_preferences cp on cp.user_id=c.user_id
  left join public.member_personality_answers ca on ca.user_id=c.user_id
  where private.joyheart_can_discover_pair(a.user_id,c.user_id)
 ), scored as (
  select x.*,
   least(100,
    least(30,shared_interests*5)
    +least(30,shared_answers*5)
    +case when lower(x.country)=lower(x.actor_country) then 15 else 0 end
    +case when x.actor_intention=x.relationship_intention then 15 else 0 end
    +case when nullif(btrim(x.bio),'') is not null then 5 else 0 end
    +case when cardinality(coalesce(x.interests,'{}'::text[]))>=3 then 5 else 0 end
   )::int score
  from candidates x
 )
 select s.user_id,s.display_name,s.age,s.country,s.region,s.city,s.bio,s.interests,s.relationship_intention,s.score,
  array_remove(array[
   case when s.actor_intention=s.relationship_intention then 'You both want a '||lower(s.relationship_intention)||'.' end,
   case when s.shared_interests>0 then 'You share '||s.shared_interests::text||' interests.' end,
   case when s.shared_answers>0 then 'You gave similar answers to connection questions.' end,
   case when lower(s.country)=lower(s.actor_country) then 'You selected the same country.' end
  ],null)::text[]
 from scored s order by s.score desc,s.user_id limit v_limit;
end;
$$;

alter function private.joyheart_discover_candidates(integer) owner to postgres;
revoke all on function private.joyheart_discover_candidates(integer) from public, anon;
grant execute on function private.joyheart_discover_candidates(integer) to authenticated;

create or replace function public.joyheart_discover_candidates(p_limit integer default 20)
returns table(candidate_id uuid,display_name text,age smallint,country text,region text,city text,bio text,interests text[],relationship_intention text,compatibility_score integer,compatibility_reasons text[])
language sql stable security invoker set search_path = '' as $$
  select * from private.joyheart_discover_candidates(p_limit);
$$;

revoke all on function public.joyheart_discover_candidates(integer) from public, anon;
grant execute on function public.joyheart_discover_candidates(integer) to authenticated;

comment on function public.joyheart_discover_candidates(integer) is
  'Returns capped public profile fields, including optional broad region, only when global discovery is explicitly enabled. Private preferences and answers are never returned.';
