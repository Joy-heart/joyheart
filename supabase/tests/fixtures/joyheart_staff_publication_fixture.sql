-- Isolated fixture for staff profile publication. Not production data.
create role anon nologin;
create role authenticated nologin;
create schema auth;
create schema private;
grant usage on schema auth, public to anon, authenticated;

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

create table public.staff_roles (
  user_id uuid primary key,
  role text not null,
  is_active boolean not null default true
);
create table public.profiles (
  user_id uuid primary key,
  display_name text not null,
  age smallint not null,
  country text not null,
  gender text not null,
  seeking text not null,
  relationship_intention text not null,
  publication_status text not null,
  is_visible boolean not null default false,
  updated_at timestamptz not null default now()
);
create table public.profile_private (user_id uuid primary key, date_of_birth date not null);
create table public.profile_photos (user_id uuid not null, moderation_status text not null);
create table public.member_personality_answers (user_id uuid primary key, answers jsonb not null);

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
  before update on public.profiles
  for each row execute function public.joyheart_guard_profile_write();

alter table public.profiles enable row level security;
create policy profiles_update_own on public.profiles
  for update to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());
grant update (display_name) on public.profiles to authenticated;
revoke update (publication_status, is_visible) on public.profiles from authenticated;
