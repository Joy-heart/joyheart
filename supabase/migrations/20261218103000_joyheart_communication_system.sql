-- JoyHeart Communication System — Phase 1 foundation
-- Extends existing match-based conversations with mode, call permissions,
-- message types, prompt responses, and call sessions.
-- Review only. Do not apply to production without approval.

begin;

-- Extend conversations
alter table public.conversations
  add column if not exists mode text not null default 'matchmaking'
    check (mode in ('casual', 'matchmaking')),
  add column if not exists status text not null default 'active'
    check (status in ('active', 'archived', 'closed_kindly', 'blocked')),
  add column if not exists user_a_call_permission text not null default 'none'
    check (user_a_call_permission in ('none', 'audio', 'video')),
  add column if not exists user_b_call_permission text not null default 'none'
    check (user_b_call_permission in ('none', 'audio', 'video')),
  add column if not exists last_sender_id uuid;

comment on column public.conversations.mode is
  'Quick Spark (casual) or Deep Dive (matchmaking). Mutual toggle supported.';
comment on column public.conversations.user_a_call_permission is
  'Call permission granted by the lower user_id participant.';
comment on column public.conversations.user_b_call_permission is
  'Call permission granted by the higher user_id participant.';

-- Extend messages for typed content
alter table public.messages
  add column if not exists type text not null default 'text'
    check (type in ('text', 'voice_note', 'prompt_card', 'date_card', 'mode_switch', 'call_log', 'system')),
  add column if not exists media_url text,
  add column if not exists media_duration_ms integer,
  add column if not exists metadata jsonb;

-- Prompt responses for Two-Step Reveal
create table if not exists public.prompt_responses (
  id uuid primary key default gen_random_uuid(),
  message_id uuid not null references public.messages(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  answer_text text not null check (char_length(btrim(answer_text)) between 1 and 500),
  submitted_at timestamptz not null default now(),
  unique (message_id, user_id)
);

alter table public.prompt_responses enable row level security;
alter table public.prompt_responses force row level security;

-- Call sessions
create table if not exists public.call_sessions (
  id uuid primary key default gen_random_uuid(),
  conversation_id uuid not null references public.conversations(id) on delete cascade,
  call_type text not null check (call_type in ('audio', 'video')),
  room_id text,
  status text not null default 'ringing'
    check (status in ('ringing', 'active', 'ended', 'missed', 'declined')),
  started_by uuid not null references auth.users(id) on delete cascade,
  started_at timestamptz not null default now(),
  ended_at timestamptz
);

alter table public.call_sessions enable row level security;
alter table public.call_sessions force row level security;

-- RLS: only conversation participants can read prompt_responses and call_sessions
create policy "participants read prompt responses"
on public.prompt_responses for select to authenticated
using (
  exists (
    select 1 from public.messages m
    join public.conversations c on c.id = m.conversation_id
    join public.profile_matches pm on pm.id = c.match_id
    where m.id = prompt_responses.message_id
      and pm.status = 'active'
      and (select auth.uid()) in (pm.member_low, pm.member_high)
  )
);

create policy "participants insert own prompt responses"
on public.prompt_responses for insert to authenticated
with check (
  user_id = (select auth.uid())
  and exists (
    select 1 from public.messages m
    join public.conversations c on c.id = m.conversation_id
    join public.profile_matches pm on pm.id = c.match_id
    where m.id = prompt_responses.message_id
      and pm.status = 'active'
      and (select auth.uid()) in (pm.member_low, pm.member_high)
  )
);

create policy "participants read call sessions"
on public.call_sessions for select to authenticated
using (
  exists (
    select 1 from public.conversations c
    join public.profile_matches pm on pm.id = c.match_id
    where c.id = call_sessions.conversation_id
      and pm.status = 'active'
      and (select auth.uid()) in (pm.member_low, pm.member_high)
  )
);

create policy "participants insert call sessions"
on public.call_sessions for insert to authenticated
with check (
  started_by = (select auth.uid())
  and exists (
    select 1 from public.conversations c
    join public.profile_matches pm on pm.id = c.match_id
    where c.id = call_sessions.conversation_id
      and pm.status = 'active'
      and (select auth.uid()) in (pm.member_low, pm.member_high)
  )
);

-- Helper: both users have submitted a prompt response
create or replace function private.joyheart_prompt_revealed(p_message_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select count(*) = 2
  from public.prompt_responses
  where message_id = p_message_id;
$$;

revoke all on function private.joyheart_prompt_revealed(uuid) from public, anon, authenticated;

commit;
