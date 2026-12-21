-- Minimal Supabase-compatible schema for member notification migration tests.
create role anon nologin;
create role authenticated nologin;
create schema auth;
create schema private;
create table auth.users (id uuid primary key);
create function auth.uid() returns uuid language sql stable as $$
  select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid
$$;
grant usage on schema auth to anon, authenticated;
grant execute on function auth.uid() to anon, authenticated;
create table public.profile_matches (
  id uuid primary key,
  member_low uuid not null,
  member_high uuid not null,
  status text not null
);
create table public.conversations (id uuid primary key, match_id uuid not null references public.profile_matches(id));
create table public.messages (
  id uuid primary key,
  conversation_id uuid not null references public.conversations(id),
  sender_id uuid not null,
  deleted_at timestamptz
);
create table public.profile_blocks (blocker_id uuid not null, blocked_id uuid not null);
create table public.conversation_member_prefs (
  user_id uuid not null, conversation_id uuid not null, notifications text not null
);
