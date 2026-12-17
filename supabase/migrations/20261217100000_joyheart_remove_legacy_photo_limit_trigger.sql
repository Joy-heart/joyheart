-- Remove the legacy duplicate photo-limit trigger.
-- The guarded trigger introduced by the secure photo pipeline remains in place.
-- This migration only changes the trigger definition; it does not alter photo data.

begin;

do $$
begin
  if not exists (
    select 1
    from pg_catalog.pg_trigger t
    join pg_catalog.pg_class c on c.oid = t.tgrelid
    join pg_catalog.pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public'
      and c.relname = 'profile_photos'
      and t.tgname = 'profile_photos_enforce_active_limit'
      and not t.tgisinternal
      and t.tgfoid = 'public.joyheart_enforce_profile_photo_limit()'::regprocedure
  ) then
    raise exception 'JOYHEART_ACTIVE_PHOTO_LIMIT_TRIGGER_MISSING';
  end if;
end;
$$;

-- The old trigger has no WHEN guard, so it also runs for removed-photo inserts.
-- Keep only the newer trigger, which skips rows already marked as removed.
drop trigger if exists joyheart_profile_photo_limit on public.profile_photos;

do $$
begin
  if exists (
    select 1
    from pg_catalog.pg_trigger t
    join pg_catalog.pg_class c on c.oid = t.tgrelid
    join pg_catalog.pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public'
      and c.relname = 'profile_photos'
      and t.tgname = 'joyheart_profile_photo_limit'
      and not t.tgisinternal
  ) then
    raise exception 'JOYHEART_LEGACY_PHOTO_LIMIT_TRIGGER_STILL_EXISTS';
  end if;

  if not exists (
    select 1
    from pg_catalog.pg_trigger t
    join pg_catalog.pg_class c on c.oid = t.tgrelid
    join pg_catalog.pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public'
      and c.relname = 'profile_photos'
      and t.tgname = 'profile_photos_enforce_active_limit'
      and not t.tgisinternal
      and t.tgfoid = 'public.joyheart_enforce_profile_photo_limit()'::regprocedure
  ) then
    raise exception 'JOYHEART_ACTIVE_PHOTO_LIMIT_TRIGGER_MISSING_AFTER_CLEANUP';
  end if;
end;
$$;

commit;
