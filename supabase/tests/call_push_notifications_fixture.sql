-- Additional isolated schema for call-notification migration validation.
create role service_role nologin;
create table public.profiles (
  user_id uuid primary key references auth.users(id),
  display_name text
);
create table public.call_sessions (
  id uuid primary key,
  conversation_id uuid not null references public.conversations(id),
  caller_id uuid not null references auth.users(id),
  callee_id uuid not null references auth.users(id),
  call_type text not null check (call_type in ('audio','video')),
  status text not null default 'ringing' check (status in ('ringing','active','missed','rejected','ended')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  started_at timestamptz,
  ended_at timestamptz
);
grant usage on schema private, public to service_role;
