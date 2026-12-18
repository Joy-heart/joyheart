-- Staff publication of a profile that is already waiting for review.
-- Review only. Do not apply to production without approval.
-- This does not enable Discovery, change photo moderation, or let a member
-- write publication_status. Moderators are not publishers.

begin;

create table if not exists public.profile_publication_reviews (
  id uuid primary key default gen_random_uuid(),
  profile_user_id uuid not null,
  reviewer_id uuid not null,
  result text not null,
  created_at timestamptz not null default pg_catalog.now(),
  constraint profile_publication_reviews_result_check check (result = 'published'),
  constraint profile_publication_reviews_not_self check (reviewer_id <> profile_user_id)
);

comment on table public.profile_publication_reviews is
  'Audit of staff profile publication. Members cannot read or write it.';

alter table public.profile_publication_reviews enable row level security;
alter table public.profile_publication_reviews force row level security;
revoke all on table public.profile_publication_reviews from public, anon, authenticated;

create or replace function private.joyheart_can_publish_profiles()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.staff_roles assignment
    where assignment.user_id = auth.uid()
      and assignment.is_active is true
      and assignment.role in ('admin', 'super_admin')
      and private.joyheart_account_can_hold_staff(assignment.user_id)
  );
$$;

alter function private.joyheart_can_publish_profiles() owner to postgres;
revoke all on function private.joyheart_can_publish_profiles() from public, anon, authenticated;

create or replace function private.joyheart_profile_ready_for_publication(p_profile_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from auth.users account
    join public.profiles profile on profile.user_id = account.id
    join public.profile_private private_profile on private_profile.user_id = profile.user_id
    where account.id = p_profile_id
      and account.email_confirmed_at is not null
      and account.deleted_at is null
      and (account.banned_until is null or account.banned_until <= pg_catalog.now())
      and profile.publication_status is distinct from 'restricted'
      and char_length(btrim(profile.display_name)) between 2 and 60
      and char_length(btrim(profile.country)) between 2 and 80
      and char_length(btrim(profile.gender)) between 1 and 40
      and char_length(btrim(profile.seeking)) between 1 and 40
      and char_length(btrim(profile.relationship_intention)) between 2 and 80
      and profile.age between 18 and 120
      and private_profile.date_of_birth <= (current_date - interval '18 years')::date
      and private_profile.date_of_birth > (current_date - interval '121 years')::date
      and exists (
        select 1
        from public.profile_photos photo
        where photo.user_id = profile.user_id
          and photo.moderation_status = 'approved'
      )
      and exists (
        select 1
        from public.member_personality_answers answers
        where answers.user_id = profile.user_id
          and pg_catalog.jsonb_typeof(answers.answers) = 'object'
          and answers.answers ?& array['communication', 'weekend', 'conflict', 'values', 'affection', 'pace']
          and jsonb_typeof(answers.answers -> 'communication') = 'string'
          and jsonb_typeof(answers.answers -> 'weekend') = 'string'
          and jsonb_typeof(answers.answers -> 'conflict') = 'string'
          and jsonb_typeof(answers.answers -> 'values') = 'string'
          and jsonb_typeof(answers.answers -> 'affection') = 'string'
          and jsonb_typeof(answers.answers -> 'pace') = 'string'
          and char_length(btrim(answers.answers ->> 'communication')) between 1 and 80
          and char_length(btrim(answers.answers ->> 'weekend')) between 1 and 80
          and char_length(btrim(answers.answers ->> 'conflict')) between 1 and 80
          and char_length(btrim(answers.answers ->> 'values')) between 1 and 80
          and char_length(btrim(answers.answers ->> 'affection')) between 1 and 80
          and char_length(btrim(answers.answers ->> 'pace')) between 1 and 80
      )
  );
$$;

alter function private.joyheart_profile_ready_for_publication(uuid) owner to postgres;
revoke all on function private.joyheart_profile_ready_for_publication(uuid) from public, anon, authenticated;

create or replace function public.joyheart_publish_member_profile(p_profile_id uuid)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_reviewer uuid := auth.uid();
  v_status text;
  v_updated integer;
begin
  if v_reviewer is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;
  if not private.joyheart_can_publish_profiles() then
    raise exception 'JOYHEART_STAFF_REQUIRED' using errcode = '42501';
  end if;
  if p_profile_id is null or p_profile_id = v_reviewer then
    raise exception 'JOYHEART_CANNOT_PUBLISH_OWN_PROFILE' using errcode = '42501';
  end if;

  select profile.publication_status
    into v_status
  from public.profiles profile
  where profile.user_id = p_profile_id
  for update;

  if v_status is distinct from 'pending_review' then
    raise exception 'JOYHEART_PROFILE_NOT_PENDING' using errcode = 'P0001';
  end if;
  if not private.joyheart_profile_ready_for_publication(p_profile_id) then
    raise exception 'JOYHEART_PROFILE_NOT_READY' using errcode = 'P0001';
  end if;

  update public.profiles
  set publication_status = 'published',
      updated_at = pg_catalog.now()
  where user_id = p_profile_id
    and publication_status = 'pending_review';

  get diagnostics v_updated = row_count;
  if v_updated <> 1 then
    raise exception 'JOYHEART_PROFILE_NOT_PENDING' using errcode = 'P0001';
  end if;

  insert into public.profile_publication_reviews (profile_user_id, reviewer_id, result)
  values (p_profile_id, v_reviewer, 'published');

  return 'published';
end;
$$;

alter function public.joyheart_publish_member_profile(uuid) owner to postgres;
revoke all on function public.joyheart_publish_member_profile(uuid) from public, anon;
grant execute on function public.joyheart_publish_member_profile(uuid) to authenticated;

comment on function public.joyheart_publish_member_profile(uuid) is
  'An active Admin or Super Admin may publish another member profile that is pending review, complete, confirmed, and has an approved photo. Moderators and members cannot. The caller cannot publish their own profile. Discovery is not enabled.';

create or replace function public.joyheart_list_profiles_pending_publication()
returns table (
  profile_id uuid,
  display_name text,
  age smallint,
  country text,
  approved_photos integer,
  answers_complete boolean,
  ready boolean
)
language sql
stable
security definer
set search_path = ''
as $$
  select
    profile.user_id,
    profile.display_name,
    profile.age,
    profile.country,
    (
      select count(*)::integer
      from public.profile_photos photo
      where photo.user_id = profile.user_id
        and photo.moderation_status = 'approved'
    ),
    exists (
      select 1
      from public.member_personality_answers answers
      where answers.user_id = profile.user_id
        and answers.answers ?& array['communication', 'weekend', 'conflict', 'values', 'affection', 'pace']
    ),
    private.joyheart_profile_ready_for_publication(profile.user_id)
  from public.profiles profile
  where private.joyheart_can_publish_profiles()
    and profile.user_id <> auth.uid()
    and profile.publication_status = 'pending_review'
  order by profile.updated_at, profile.user_id;
$$;

alter function public.joyheart_list_profiles_pending_publication() owner to postgres;
revoke all on function public.joyheart_list_profiles_pending_publication() from public, anon;
grant execute on function public.joyheart_list_profiles_pending_publication() to authenticated;

comment on function public.joyheart_list_profiles_pending_publication() is
  'Returns display fields for other members waiting for publication. Admin and Super Admin only. No email, birth date, photo path, or answers.';

commit;
