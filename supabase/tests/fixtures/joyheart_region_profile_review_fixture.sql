-- Isolated PostgreSQL 17 fixture for the reviewed region and profile-review migration.
-- It is not production data. Discovery stays closed until a test turns it on here.
create role anon nologin;
create role authenticated nologin;
create schema auth;
create schema private;
grant usage on schema auth, private, public to anon, authenticated;

create table auth.users (
  id uuid primary key,
  email_confirmed_at timestamptz,
  deleted_at timestamptz,
  banned_until timestamptz
);
create function auth.uid() returns uuid language sql stable as $$
  select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid
$$;
grant execute on function auth.uid() to anon, authenticated;

create table private.joyheart_feature_flags (
  flag_key text primary key,
  enabled boolean not null default false
);
insert into private.joyheart_feature_flags(flag_key, enabled) values ('member_discovery', false);
create function private.joyheart_discovery_is_open() returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce((select enabled from private.joyheart_feature_flags where flag_key = 'member_discovery'), false);
$$;
revoke all on function private.joyheart_discovery_is_open() from public, anon, authenticated;

create table public.profiles (
  user_id uuid primary key,
  display_name text not null,
  age smallint not null,
  country text not null,
  city text,
  bio text,
  interests text[] not null default '{}',
  relationship_intention text not null,
  seeking text not null,
  gender text not null,
  is_visible boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  publication_status text not null
);
create table public.profile_private (user_id uuid primary key, date_of_birth date not null);
create table public.profile_photos (user_id uuid not null, moderation_status text not null);
create table public.member_discovery_preferences (
  user_id uuid primary key,
  preferred_age_min smallint not null,
  preferred_age_max smallint not null,
  preferred_countries text[] not null default '{}',
  preferred_languages text[] not null default '{}',
  relationship_intentions text[] not null default '{}',
  discovery_enabled boolean not null default false
);
create table public.member_personality_answers (user_id uuid primary key, answers jsonb not null default '{}');
create table public.profile_interactions (
  id uuid primary key default gen_random_uuid(),
  actor_id uuid not null,
  target_id uuid not null,
  action text not null,
  unique (actor_id, target_id)
);
create table public.profile_blocks (
  blocker_id uuid not null,
  blocked_id uuid not null,
  unique (blocker_id, blocked_id)
);
create table public.profile_matches (
  id uuid primary key default gen_random_uuid(),
  member_low uuid not null,
  member_high uuid not null,
  status text not null default 'active',
  unique (member_low, member_high)
);

create table public.staff_roles (
  user_id uuid primary key,
  role text not null,
  is_active boolean not null default true
);
revoke all on table public.staff_roles from public, anon, authenticated;

create function private.joyheart_account_can_hold_staff(p_user uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from auth.users account
    where account.id = p_user
      and account.email_confirmed_at is not null
      and account.deleted_at is null
      and (account.banned_until is null or account.banned_until <= pg_catalog.now())
  );
$$;
revoke all on function private.joyheart_account_can_hold_staff(uuid) from public, anon, authenticated;

create function private.joyheart_is_match_eligible(p_user_id uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1
    from auth.users u
    join public.profiles p on p.user_id = u.id
    join public.profile_private pp on pp.user_id = u.id
    where u.id = p_user_id
      and u.email_confirmed_at is not null
      and u.deleted_at is null
      and (u.banned_until is null or u.banned_until <= pg_catalog.now())
      and pp.date_of_birth <= (current_date - interval '18 years')::date
      and pp.date_of_birth > (current_date - interval '121 years')::date
      and p.publication_status = 'published'
      and exists (
        select 1 from public.profile_photos ph
        where ph.user_id = u.id and ph.moderation_status = 'approved'
      )
  );
$$;
revoke all on function private.joyheart_is_match_eligible(uuid) from public, anon, authenticated;

create function private.joyheart_preference_accepts(p_seeking text, p_gender text) returns boolean
language sql immutable security definer set search_path = '' as $$
  select case lower(btrim(coalesce(p_seeking, '')))
    when 'everyone' then lower(btrim(coalesce(p_gender, ''))) in ('man', 'woman', 'non-binary', 'prefer not to say')
    when 'men' then lower(btrim(coalesce(p_gender, ''))) = 'man'
    when 'women' then lower(btrim(coalesce(p_gender, ''))) = 'woman'
    else false
  end;
$$;
revoke all on function private.joyheart_preference_accepts(text, text) from public, anon, authenticated;

create function private.joyheart_discover_candidates(p_limit integer default 20)
returns table(candidate_id uuid, display_name text, age smallint, country text, city text, bio text, interests text[], relationship_intention text, compatibility_score integer, compatibility_reasons text[])
language sql stable security definer set search_path = '' as $$
  select null::uuid, null::text, null::smallint, null::text, null::text, null::text, null::text[], null::text, null::integer, null::text[] where false
$$;
create function public.joyheart_discover_candidates(p_limit integer default 20)
returns table(candidate_id uuid, display_name text, age smallint, country text, city text, bio text, interests text[], relationship_intention text, compatibility_score integer, compatibility_reasons text[])
language sql stable security invoker set search_path = '' as $$
  select * from private.joyheart_discover_candidates(p_limit)
$$;

alter table public.profiles enable row level security;
create policy profiles_read_owner_or_published on public.profiles
  for select to authenticated using (user_id = auth.uid() or publication_status = 'published');
create policy profiles_insert_own_draft on public.profiles
  for insert to authenticated with check (user_id = auth.uid() and publication_status = 'draft' and is_visible = false);
create policy profiles_update_own on public.profiles
  for update to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());

create function public.joyheart_guard_profile_write() returns trigger
language plpgsql set search_path = '' as $$
begin
  if current_user = 'authenticated' then
    if tg_op = 'UPDATE' and (
      new.publication_status is distinct from old.publication_status
      or new.is_visible is distinct from old.is_visible
    ) then
      raise exception 'JOYHEART_PROFILE_PUBLICATION_STAFF_ONLY' using errcode = '42501';
    end if;
  end if;
  new.is_visible := (new.publication_status = 'published');
  return new;
end;
$$;
create trigger joyheart_profiles_guard_write
  before insert or update on public.profiles
  for each row execute function public.joyheart_guard_profile_write();

grant select, insert, update on public.profiles to authenticated;
grant select on public.profile_private, public.profile_photos, public.member_discovery_preferences,
  public.member_personality_answers, public.profile_blocks, public.profile_interactions, public.profile_matches
  to authenticated;
