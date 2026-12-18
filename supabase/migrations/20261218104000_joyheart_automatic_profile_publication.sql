-- Automatic profile publication for fully eligible members.
-- Review only. Do not apply to production without approval.
-- Does not enable Discovery or change photo moderation.

begin;

-- Allow automatic publication in the audit log
alter table public.profile_publication_reviews
  drop constraint if exists profile_publication_reviews_result_check;

alter table public.profile_publication_reviews
  add constraint profile_publication_reviews_result_check
  check (result in ('published', 'auto_published'));

-- System reviewer for automatic events (not a real member)
-- Using a fixed UUID that will never match a real auth.users id in normal operation.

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
begin
  if v_actor is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;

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

  -- Already published: idempotent
  if v_status = 'published' then
    return 'published';
  end if;

  -- Restricted or other non-draft states stay as-is
  if v_status not in ('draft', 'pending_review') then
    raise exception 'This profile cannot be submitted' using errcode = '42501';
  end if;

  -- Recheck full eligibility using the existing private function
  v_ready := private.joyheart_profile_ready_for_publication(v_actor);

  select exists (
    select 1 from public.profile_photos photo
    where photo.user_id = v_actor
      and photo.moderation_status = 'approved'
  ) into v_has_approved_photo;

  -- AUTOMATIC PUBLISH: all checks pass including approved photo
  if v_ready and v_has_approved_photo then
    update public.profiles
    set publication_status = 'published',
        updated_at = pg_catalog.now()
    where user_id = v_actor
      and publication_status in ('draft', 'pending_review');

    get diagnostics v_updated = row_count;
    if v_updated = 1 then
      -- System-generated audit. reviewer_id is a fixed non-member UUID.
      -- Members cannot insert (all privileges revoked on the table).
      insert into public.profile_publication_reviews (profile_user_id, reviewer_id, result)
      select v_actor, '00000000-0000-4000-8000-000000000001'::uuid, 'auto_published'
      where not exists (
        select 1 from public.profile_publication_reviews r
        where r.profile_user_id = v_actor
          and r.result = 'auto_published'
      );
      return 'published';
    end if;
  end if;

  -- PENDING REVIEW: complete enough for human review but not auto-ready
  -- (e.g. only pending photos, or other flags)
  if v_status = 'draft' then
    update public.profiles
    set publication_status = 'pending_review',
        updated_at = pg_catalog.now()
    where user_id = v_actor
      and publication_status = 'draft';
  end if;

  return 'pending_review';
end;
$$;

alter function public.joyheart_submit_profile_for_review() owner to postgres;
revoke all on function public.joyheart_submit_profile_for_review() from public, anon;
grant execute on function public.joyheart_submit_profile_for_review() to authenticated;

comment on function public.joyheart_submit_profile_for_review() is
  'Owner may submit only their own profile. Fully eligible profiles (confirmed email, adult DOB, complete fields, string compatibility answers, approved photo, no restrictions) are published automatically. Otherwise the profile moves to pending_review. Members cannot publish other members or force publication.';

commit;
