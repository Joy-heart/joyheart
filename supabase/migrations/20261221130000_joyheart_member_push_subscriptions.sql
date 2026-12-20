-- Per-device Web Push subscriptions. Delivery is activated only after the trusted sender is deployed.
create table if not exists public.member_push_subscriptions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  endpoint text not null,
  p256dh text not null,
  auth text not null,
  created_at timestamptz not null default pg_catalog.now(),
  updated_at timestamptz not null default pg_catalog.now(),
  constraint member_push_subscriptions_endpoint_unique unique (endpoint),
  constraint member_push_subscriptions_endpoint_length check (char_length(endpoint) between 12 and 2048),
  constraint member_push_subscriptions_endpoint_https check (
    endpoint ~ '^https://[^/@[:space:]]+(/|$)'
    and endpoint !~ '^https://(localhost|127\\.|10\\.|192\\.168\\.|172\\.(1[6-9]|2[0-9]|3[0-1])\\.|\\[::1\\])'
  ),
  constraint member_push_subscriptions_key_lengths check (
    char_length(p256dh) between 40 and 200
    and p256dh ~ '^[A-Za-z0-9_-]+
);

create index if not exists member_push_subscriptions_user_idx
  on public.member_push_subscriptions(user_id);

alter table public.member_push_subscriptions enable row level security;
alter table public.member_push_subscriptions force row level security;
revoke all on public.member_push_subscriptions from public, anon, authenticated;
grant select, insert, update, delete on public.member_push_subscriptions to authenticated;

drop policy if exists member_push_subscriptions_owner on public.member_push_subscriptions;
create policy member_push_subscriptions_owner
  on public.member_push_subscriptions for all to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

create or replace function private.joyheart_guard_push_subscription()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.user_id is distinct from auth.uid() then
    raise exception 'JOYHEART_PUSH_SUBSCRIPTION_OWNER' using errcode = '42501';
  end if;
  new.updated_at = pg_catalog.now();
  if tg_op = 'INSERT' then new.created_at = pg_catalog.now(); end if;
  return new;
end;
$$;

alter function private.joyheart_guard_push_subscription() owner to postgres;
revoke all on function private.joyheart_guard_push_subscription() from public, anon;
grant execute on function private.joyheart_guard_push_subscription() to authenticated;

drop trigger if exists member_push_subscriptions_guard on public.member_push_subscriptions;
create trigger member_push_subscriptions_guard
  before insert or update on public.member_push_subscriptions
  for each row execute function private.joyheart_guard_push_subscription();

    and char_length(auth) between 16 and 100
    and auth ~ '^[A-Za-z0-9_-]+
);

create index if not exists member_push_subscriptions_user_idx
  on public.member_push_subscriptions(user_id);

alter table public.member_push_subscriptions enable row level security;
alter table public.member_push_subscriptions force row level security;
revoke all on public.member_push_subscriptions from public, anon, authenticated;
grant select, insert, update, delete on public.member_push_subscriptions to authenticated;

drop policy if exists member_push_subscriptions_owner on public.member_push_subscriptions;
create policy member_push_subscriptions_owner
  on public.member_push_subscriptions for all to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

create or replace function private.joyheart_guard_push_subscription()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.user_id is distinct from auth.uid() then
    raise exception 'JOYHEART_PUSH_SUBSCRIPTION_OWNER' using errcode = '42501';
  end if;
  new.updated_at = pg_catalog.now();
  if tg_op = 'INSERT' then new.created_at = pg_catalog.now(); end if;
  return new;
end;
$$;

alter function private.joyheart_guard_push_subscription() owner to postgres;
revoke all on function private.joyheart_guard_push_subscription() from public, anon;
grant execute on function private.joyheart_guard_push_subscription() to authenticated;

drop trigger if exists member_push_subscriptions_guard on public.member_push_subscriptions;
create trigger member_push_subscriptions_guard
  before insert or update on public.member_push_subscriptions
  for each row execute function private.joyheart_guard_push_subscription();

  )
);

create index if not exists member_push_subscriptions_user_idx
  on public.member_push_subscriptions(user_id);

alter table public.member_push_subscriptions enable row level security;
alter table public.member_push_subscriptions force row level security;
revoke all on public.member_push_subscriptions from public, anon, authenticated;
grant select, insert, update, delete on public.member_push_subscriptions to authenticated;

drop policy if exists member_push_subscriptions_owner on public.member_push_subscriptions;
create policy member_push_subscriptions_owner
  on public.member_push_subscriptions for all to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

create or replace function private.joyheart_guard_push_subscription()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.user_id is distinct from auth.uid() then
    raise exception 'JOYHEART_PUSH_SUBSCRIPTION_OWNER' using errcode = '42501';
  end if;
  new.updated_at = pg_catalog.now();
  if tg_op = 'INSERT' then new.created_at = pg_catalog.now(); end if;
  return new;
end;
$$;

alter function private.joyheart_guard_push_subscription() owner to postgres;
revoke all on function private.joyheart_guard_push_subscription() from public, anon;
grant execute on function private.joyheart_guard_push_subscription() to authenticated;

drop trigger if exists member_push_subscriptions_guard on public.member_push_subscriptions;
create trigger member_push_subscriptions_guard
  before insert or update on public.member_push_subscriptions
  for each row execute function private.joyheart_guard_push_subscription();
