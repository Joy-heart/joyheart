-- Automatic profile publication for fully eligible members.
-- Review only. Do not apply to production without approval.
-- Does not enable Discovery or change photo moderation.

begin;

-- Allow automatic publication in the audit log.
-- Members cannot insert (privileges remain revoked on the table).
alter table public.profile_publication_reviews
  drop constraint if exists profile_publication_reviews_result_check;

alter table public.profile_publication_reviews
  add constraint profile_publication_reviews_result_check
  check (result in ('published', 'auto_published'));

-- Fixed system reviewer UUID. This is not a real auth.users row and cannot
-- be confused with a staff reviewer. Members cannot forge these events.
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
  v_ready boolean;
  v_has_approved_photo boolean;
  v_has_pending_photo boolean;
  v_fields_complete boolean;
  v_answers_complete boolean;
begin
  if v_actor is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;

  -- Reject unverified, deleted, or banned accounts immediately.
  if not exists (
    select 1
    from auth.users account
    where account.id = v_actor
      and account.email_confirmed_at is not null
      and account.deleted_at is null
      and (account.banned_until is null or account.banned_until <= pg_catalog.now())
  ) then
    raise exception 'Verify your email and use an active account before submitting' using errcode = '42501';
  end if;

  select p.publication_status
    into v_status
  from public.profiles p
  where p.user_id = v_actor
  for update;

  if v_status is null then
    raise exception 'Save your profile details first' using errcode = 'P0001';
  end if;

  -- Already published: idempotent, no new audit.
  if v_status = 'published' then
    return 'published';
  end if;

  -- Restricted or other non-submittable states.
  if v_status not in ('draft', 'pending_review') then
    raise exception 'This profile cannot be submitted' using errcode = '42501';
  end if;

  -- Full readiness (includes approved photo + string answers + adult DOB + fields).
  v_ready := private.joyheart_profile_ready_for_publication(v_actor);

  select exists (
    select 1 from public.profile_photos photo
    where photo.user_id = v_actor and photo.moderation_status = 'approved'
  ) into v_has_approved_photo;

  select exists (
    select 1 from public.profile_photos photo
    where photo.user_id = v_actor and photo.moderation_status = 'pending'
  ) into v_has_pending_photo;

  -- AUTOMATIC PUBLISH only when every check passes.
  if v_ready and v_has_approved_photo then
    update public.profiles
    set publication_status = 'published',
        updated_at = pg_catalog.now()
    where user_id = v_actor
      and publication_status in ('draft', 'pending_review');

    get diagnostics v_updated = row_count;
    if v_updated = 1 then
      insert into public.profile_publication_reviews (profile_user_id, reviewer_id, result)
      select v_actor, '00000000-0000-4000-8000-000000000001'::uuid, 'auto_published'
      where not exists (
        select 1 from public.profile_publication_reviews r
        where r.profile_user_id = v_actor and r.result = 'auto_published'
      );
    end if;
    return 'published';
  end if;

  -- Pending photo: stay unpublished, do not move to pending_review.
  if v_has_pending_photo and not v_has_approved_photo then
    return 'photo_pending';
  end if;

  -- Incomplete fields or answers: remain draft.
  select exists (
    select 1 from public.profiles p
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
  ) into v_fields_complete;

  select exists (
    select 1 from public.member_personality_answers a
    where a.user_id = v_actor
      and pg_catalog.jsonb_typeof(a.answers) = 'object'
      and a.answers ?& array['communication','weekend','conflict','values','affection','pace']
      and jsonb_typeof(a.answers -> 'communication') = 'string'
      and jsonb_typeof(a.answers -> 'weekend') = 'string'
      and jsonb_typeof(a.answers -> 'conflict') = 'string'
      and jsonb_typeof(a.answers -> 'values') = 'string'
      and jsonb_typeof(a.answers -> 'affection') = 'string'
      and jsonb_typeof(a.answers -> 'pace') = 'string'
      and char_length(btrim(a.answers ->> 'communication')) between 1 and 80
      and char_length(btrim(a.answers ->> 'weekend')) between 1 and 80
      and char_length(btrim(a.answers ->> 'conflict')) between 1 and 80
      and char_length(btrim(a.answers ->> 'values')) between 1 and 80
      and char_length(btrim(a.answers ->> 'affection')) between 1 and 80
      and char_length(btrim(a.answers ->> 'pace')) between 1 and 80
  ) into v_answers_complete;

  if not v_fields_complete or not v_answers_complete then
    return 'not_ready';
  end if;

  -- Suspicious / flagged cases that are otherwise complete: move to pending_review.
  if v_status = 'draft' then
    update public.profiles
    set publication_status = 'pending_review',
        updated_at = pg_catalog.now()
    where user_id = v_actor and publication_status = 'draft';
  end if;

  return 'pending_review';
end;
$$;

alter function public.joyheart_submit_profile_for_review() owner to postgres;
revoke all on function public.joyheart_submit_profile_for_review() from public, anon;
grant execute on function public.joyheart_submit_profile_for_review() to authenticated;

comment on function public.joyheart_submit_profile_for_review() is
  'Owner may submit only their own profile. Fully eligible profiles with an approved photo are published automatically and audited with a fixed system reviewer UUID. Incomplete profiles remain draft (not_ready). Pending photos return photo_pending without publishing. Suspicious cases move to pending_review. Restricted, deleted, banned, or unverified accounts are rejected. Members cannot forge audit records.';

commit;
