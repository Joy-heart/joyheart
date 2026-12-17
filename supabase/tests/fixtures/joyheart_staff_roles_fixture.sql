-- Synthetic staff-role fixture. No production data is used.
create schema if not exists auth;
create schema if not exists private;

do $$
begin
  if not exists (select 1 from pg_catalog.pg_roles where rolname = 'authenticated') then
    create role authenticated nologin;
  end if;
  if not exists (select 1 from pg_catalog.pg_roles where rolname = 'anon') then
    create role anon nologin;
  end if;
end
$$;

create table if not exists auth.users (
  id uuid primary key,
  email text,
  email_confirmed_at timestamptz,
  deleted_at timestamptz,
  banned_until timestamptz
);

create or replace function auth.uid()
returns uuid
language sql
stable
as $$
  select nullif(pg_catalog.current_setting('request.jwt.claim.sub', true), '')::uuid
$$;

grant usage on schema auth to authenticated, anon;
grant execute on function auth.uid() to authenticated, anon;

create table if not exists public.staff_roles (
  user_id uuid primary key references auth.users(id) on delete cascade,
  role text not null check (role in ('moderator', 'admin')),
  is_active boolean not null default true,
  created_at timestamptz not null default pg_catalog.now(),
  created_by uuid references auth.users(id) on delete set null
);
alter table public.staff_roles enable row level security;
alter table public.staff_roles force row level security;
revoke all on table public.staff_roles from public, anon, authenticated;

insert into auth.users (id, email, email_confirmed_at, deleted_at, banned_until) values
  ('11111111-1111-4111-8111-111111111111', 'jonathankenyanya4@gmail.com', now(), null, null),
  ('22222222-2222-4222-8222-222222222222', 'jkenyanya97@gmail.com', now(), null, null),
  ('33333333-3333-4333-8333-333333333333', 'joyheartapp@gmail.com', null, null, null),
  ('44444444-4444-4444-8444-444444444444', 'moderator@example.com', now(), null, null),
  ('55555555-5555-4555-8555-555555555555', 'second.super@example.com', now(), null, null),
  ('66666666-6666-4666-8666-666666666666', 'member@example.com', now(), null, null),
  ('77777777-7777-4777-8777-777777777777', 'unverified@example.com', null, null, null),
  ('88888888-8888-4888-8888-888888888888', 'deleted@example.com', now(), now(), null),
  ('99999999-9999-4999-8999-999999999999', 'banned@example.com', now(), null, now() + interval '7 days')
on conflict (id) do nothing;
