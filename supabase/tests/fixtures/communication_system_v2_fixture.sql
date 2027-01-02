do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'anon') then
    create role anon nologin;
  end if;
  if not exists (select 1 from pg_roles where rolname = 'authenticated') then
    create role authenticated nologin;
  end if;
  if not exists (select 1 from pg_roles where rolname = 'service_role') then
    create role service_role nologin bypassrls;
  end if;
end $$;
create schema auth;
create schema private;
create schema storage;
grant usage on schema auth, private, storage to authenticated, service_role;
create table auth.users(id uuid primary key);
create or replace function auth.uid() returns uuid language sql stable as $$
select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid
$$;
create table public.profile_matches(id uuid primary key, member_low uuid not null references auth.users(id), member_high uuid not null references auth.users(id), status text not null);
create table public.conversations(id uuid primary key, match_id uuid not null references public.profile_matches(id));
create table public.profile_blocks(blocker_id uuid not null references auth.users(id), blocked_id uuid not null references auth.users(id), primary key(blocker_id,blocked_id));
create table public.opening_prompts(id uuid primary key, mode text not null, is_active boolean not null default true);
create table storage.buckets(id text primary key, name text not null, public boolean not null default false, file_size_limit bigint, allowed_mime_types text[]);
create table storage.objects(id uuid primary key default gen_random_uuid(), bucket_id text not null references storage.buckets(id), name text not null);
create or replace function private.joyheart_member_in_active_conversation(p_conversation_id uuid)
returns boolean language sql stable security definer set search_path = '' as $$
select exists(select 1 from public.conversations c join public.profile_matches m on m.id=c.match_id
where c.id=p_conversation_id and m.status='active' and auth.uid() in (m.member_low,m.member_high)
and not exists(select 1 from public.profile_blocks b where (b.blocker_id=m.member_low and b.blocked_id=m.member_high) or (b.blocker_id=m.member_high and b.blocked_id=m.member_low)))
$$;
create or replace function private.joyheart_active_conversation_pair(p_conversation_id uuid,p_actor uuid)
returns table(match_id uuid,member_low uuid,member_high uuid)
language sql stable security definer set search_path = '' as $$
select m.id,m.member_low,m.member_high from public.conversations c join public.profile_matches m on m.id=c.match_id
where c.id=p_conversation_id and m.status='active' and p_actor in (m.member_low,m.member_high)
and not exists(select 1 from public.profile_blocks b where (b.blocker_id=m.member_low and b.blocked_id=m.member_high) or (b.blocker_id=m.member_high and b.blocked_id=m.member_low))
$$;
alter function private.joyheart_member_in_active_conversation(uuid) owner to postgres;
alter function private.joyheart_active_conversation_pair(uuid,uuid) owner to postgres;
revoke all on function private.joyheart_active_conversation_pair(uuid,uuid) from public,anon,authenticated;
