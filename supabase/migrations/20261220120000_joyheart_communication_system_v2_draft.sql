-- JoyHeart Communication System V2 — REVIEW DRAFT ONLY.
-- This migration is intentionally unapplied. Do not run against production until
-- independently reviewed and explicitly approved by the user.
--
-- Security model:
--   * exposed tables: authenticated SELECT only; no anon grants.
--   * all writes: SECURITY DEFINER private RPCs reached through public wrappers.
--   * every conversation read/write is gated by BOTH existing helpers:
--       private.joyheart_member_in_active_conversation(uuid)
--       private.joyheart_active_conversation_pair(uuid, uuid)
--   * reporting remains non-blocking; only an actual block / inactive match severs access.
--   * voice object upload/download is server-mediated; no client storage object grants.
--
-- Dependencies verified on main/live:
--   conversations(id, match_id), profile_matches(id, member_low, member_high, status),
--   profile_blocks(blocker_id, blocked_id), and the two helpers above.
--   The active-pair helper returns TABLE(match_id, member_low, member_high).

begin;

create table if not exists public.prompt_rounds (
  id uuid primary key default gen_random_uuid(),
  match_id uuid not null references public.profile_matches(id) on delete cascade,
  conversation_id uuid not null references public.conversations(id) on delete cascade,
  mode text not null check (mode in ('quick_spark', 'deep_dive')),
  prompt_id uuid references public.opening_prompts(id),
  status text not null default 'answering'
    check (status in ('answering', 'revealed', 'skipped', 'exited')),
  created_by uuid not null references auth.users(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  revealed_at timestamptz,
  completed_at timestamptz,
  constraint prompt_round_reveal_state check (
    (status = 'revealed' and revealed_at is not null)
    or (status <> 'revealed' and revealed_at is null)
  )
);

create unique index if not exists prompt_rounds_one_open_per_match
  on public.prompt_rounds(match_id) where status = 'answering';
create index if not exists prompt_rounds_conversation_created
  on public.prompt_rounds(conversation_id, created_at desc);

create table if not exists public.prompt_responses (
  id uuid primary key default gen_random_uuid(),
  round_id uuid not null references public.prompt_rounds(id) on delete cascade,
  sender_id uuid not null references auth.users(id) on delete cascade,
  response_body text not null check (char_length(btrim(response_body)) between 1 and 2000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  submitted_at timestamptz,
  unique(round_id, sender_id)
);
create index if not exists prompt_responses_round_submitted
  on public.prompt_responses(round_id, submitted_at);

create table if not exists public.conversation_call_permissions (
  conversation_id uuid not null references public.conversations(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  permission text not null default 'none' check (permission in ('none', 'audio', 'video')),
  updated_at timestamptz not null default now(),
  primary key(conversation_id, user_id)
);

create table if not exists public.call_sessions (
  id uuid primary key default gen_random_uuid(),
  conversation_id uuid not null references public.conversations(id) on delete cascade,
  caller_id uuid not null references auth.users(id),
  callee_id uuid not null references auth.users(id),
  call_type text not null check (call_type in ('audio', 'video')),
  status text not null default 'ringing'
    check (status in ('ringing', 'active', 'ended', 'rejected', 'missed')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  started_at timestamptz,
  ended_at timestamptz,
  constraint call_session_distinct_members check (caller_id <> callee_id),
  constraint call_session_timestamps check (
    (status = 'active' and started_at is not null and ended_at is null)
    or (status in ('ended', 'rejected', 'missed') and ended_at is not null)
    or (status = 'ringing' and started_at is null and ended_at is null)
  )
);
create index if not exists call_sessions_conversation_created
  on public.call_sessions(conversation_id, created_at desc);

create table if not exists public.conversation_voice_notes (
  id uuid primary key default gen_random_uuid(),
  conversation_id uuid not null references public.conversations(id) on delete cascade,
  sender_id uuid not null references auth.users(id) on delete cascade,
  object_path text not null unique,
  mime_type text not null check (mime_type in ('audio/webm', 'audio/mp4', 'audio/ogg')),
  byte_size bigint not null check (byte_size between 1 and 10485760),
  duration_ms integer not null check (duration_ms between 1 and 120000),
  created_at timestamptz not null default now(),
  deleted_at timestamptz,
  upload_complete boolean not null default false
);
create index if not exists conversation_voice_notes_conversation_created
  on public.conversation_voice_notes(conversation_id, created_at desc);

-- Private bucket: browser clients receive no object privileges. Only verified
-- server routes using the service-role client may write/read these objects.
insert into storage.buckets(id, name, public, file_size_limit, allowed_mime_types)
values ('joyheart-private-voice-notes', 'joyheart-private-voice-notes', false, 10485760,
        array['audio/webm', 'audio/mp4', 'audio/ogg'])
on conflict (id) do update set public = false, file_size_limit = 10485760,
  allowed_mime_types = excluded.allowed_mime_types;

alter table public.prompt_rounds enable row level security;
alter table public.prompt_rounds force row level security;
alter table public.prompt_responses enable row level security;
alter table public.prompt_responses force row level security;
alter table public.conversation_call_permissions enable row level security;
alter table public.conversation_call_permissions force row level security;
alter table public.call_sessions enable row level security;
alter table public.call_sessions force row level security;
alter table public.conversation_voice_notes enable row level security;
alter table public.conversation_voice_notes force row level security;

revoke all on table public.prompt_rounds, public.prompt_responses,
  public.conversation_call_permissions, public.call_sessions,
  public.conversation_voice_notes from public, anon, authenticated;
grant select on table public.prompt_rounds, public.prompt_responses,
  public.conversation_call_permissions, public.call_sessions,
  public.conversation_voice_notes to authenticated;

-- Shared authorization primitive: require both the existing participant helper
-- and the existing active-pair helper, which also excludes blocks/status=blocked.
create or replace function private.joyheart_require_v2_conversation(p_conversation_id uuid)
returns table(match_id uuid, member_low uuid, member_high uuid)
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_actor uuid := (select auth.uid());
begin
  if v_actor is null
     or not private.joyheart_member_in_active_conversation(p_conversation_id) then
    raise exception 'Conversation is unavailable' using errcode = '42501';
  end if;
  return query
    select pair.match_id, pair.member_low, pair.member_high
    from private.joyheart_active_conversation_pair(p_conversation_id, v_actor) pair
    where pair.match_id is not null;
  if not found then
    raise exception 'Conversation is unavailable' using errcode = '42501';
  end if;
end;
$$;
alter function private.joyheart_require_v2_conversation(uuid) owner to postgres;
revoke all on function private.joyheart_require_v2_conversation(uuid) from public, anon, authenticated;

-- RLS-safe wrapper: the existing pair helper is intentionally not executable
-- by authenticated clients. This SECURITY DEFINER predicate calls both
-- established authorization helpers as its owner without widening their ACL.
create or replace function private.joyheart_v2_can_access_conversation(p_conversation_id uuid)
returns boolean
language plpgsql stable security definer set search_path = ''
as $$
begin
  if (select auth.uid()) is null
     or not private.joyheart_member_in_active_conversation(p_conversation_id) then
    return false;
  end if;
  return exists (
    select 1
    from private.joyheart_active_conversation_pair(p_conversation_id, (select auth.uid()))
  );
end;
$$;
alter function private.joyheart_v2_can_access_conversation(uuid) owner to postgres;
revoke all on function private.joyheart_v2_can_access_conversation(uuid) from public, anon;
grant execute on function private.joyheart_v2_can_access_conversation(uuid) to authenticated;

-- Serialize V2 writes with the same pair lock used by blocking and message edits.
-- Re-read authorization after taking the lock so a concurrent block wins cleanly.
create or replace function private.joyheart_lock_v2_conversation(p_conversation_id uuid)
returns table(match_id uuid, member_low uuid, member_high uuid)
language plpgsql volatile security definer set search_path = ''
as $$
declare v_pair record;
begin
  select * into v_pair from private.joyheart_require_v2_conversation(p_conversation_id);
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(v_pair.member_low::text || ':' || v_pair.member_high::text, 481516)
  );
  return query
    select pair.match_id, pair.member_low, pair.member_high
    from private.joyheart_require_v2_conversation(p_conversation_id) pair;
  if not found then
    raise exception 'Conversation is unavailable' using errcode = '42501';
  end if;
end;
$$;
alter function private.joyheart_lock_v2_conversation(uuid) owner to postgres;
revoke all on function private.joyheart_lock_v2_conversation(uuid) from public, anon, authenticated;

drop policy if exists prompt_rounds_participant_read on public.prompt_rounds;
create policy prompt_rounds_participant_read on public.prompt_rounds
for select to authenticated using (
  private.joyheart_v2_can_access_conversation(conversation_id)
  and exists (
    select 1 from public.profile_matches match_row
    where match_row.id = prompt_rounds.match_id
      and match_row.status = 'active'
  )
);

create or replace function private.joyheart_prompt_round_both_submitted(p_round_id uuid)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select coalesce((
    select private.joyheart_v2_can_access_conversation(round.conversation_id)
      and exists (
        select 1 from public.profile_matches match_row
        where match_row.id = round.match_id and match_row.status = 'active'
      )
      and (
        select count(*) = 2
        from public.prompt_responses response
        join public.profile_matches match_row on match_row.id = round.match_id
        where response.round_id = round.id
          and response.submitted_at is not null
          and response.sender_id in (match_row.member_low, match_row.member_high)
      )
    from public.prompt_rounds round
    where round.id = p_round_id
  ), false);
$$;
alter function private.joyheart_prompt_round_both_submitted(uuid) owner to postgres;
revoke all on function private.joyheart_prompt_round_both_submitted(uuid) from public, anon;
grant execute on function private.joyheart_prompt_round_both_submitted(uuid) to authenticated;

drop policy if exists prompt_responses_two_step_read on public.prompt_responses;
create policy prompt_responses_two_step_read on public.prompt_responses
for select to authenticated using (
  exists (
    select 1
    from public.prompt_rounds round
    where round.id = prompt_responses.round_id
      and private.joyheart_v2_can_access_conversation(round.conversation_id)
      and exists (
        select 1 from public.profile_matches match_row
        where match_row.id = round.match_id and match_row.status = 'active'
      )
      and (
        prompt_responses.sender_id = (select auth.uid())
        or private.joyheart_prompt_round_both_submitted(round.id)
      )
  )
);

drop policy if exists conversation_call_permissions_participant_read on public.conversation_call_permissions;
create policy conversation_call_permissions_participant_read on public.conversation_call_permissions
for select to authenticated using (
  private.joyheart_v2_can_access_conversation(conversation_id)
);

drop policy if exists call_sessions_participant_read on public.call_sessions;
create policy call_sessions_participant_read on public.call_sessions
for select to authenticated using (
  private.joyheart_v2_can_access_conversation(conversation_id)
);

drop policy if exists conversation_voice_notes_participant_read on public.conversation_voice_notes;
create policy conversation_voice_notes_participant_read on public.conversation_voice_notes
for select to authenticated using (
  deleted_at is null and upload_complete is true
  and private.joyheart_v2_can_access_conversation(conversation_id)
);

-- A transaction-local capability prevents direct client writes and direct
-- changes to reveal/session state, even if table grants are later broadened.
create or replace function private.joyheart_v2_write_guard()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  if current_setting('joyheart.v2_rpc_write', true) is distinct from 'on' then
    raise exception 'Use the approved conversation action' using errcode = '42501';
  end if;
  if tg_table_name = 'prompt_rounds' then
    if tg_op = 'UPDATE' then
      if new.revealed_at is distinct from old.revealed_at or new.status = 'revealed' then
        if current_setting('joyheart.v2_reveal_write', true) is distinct from 'on' then
          raise exception 'Reveal state is controlled by the submit action' using errcode = '42501';
        end if;
      end if;
    end if;
  elsif tg_table_name = 'call_sessions' then
    if tg_op = 'UPDATE' then
      if not (
        (old.status = 'ringing' and new.status in ('active', 'rejected', 'missed'))
        or (old.status = 'active' and new.status = 'ended')
        or (old.status = new.status)
      ) then
        raise exception 'Invalid call-session transition' using errcode = '22023';
      end if;
    end if;
  end if;
  return new;
end;
$$;
alter function private.joyheart_v2_write_guard() owner to postgres;
revoke all on function private.joyheart_v2_write_guard() from public, anon, authenticated;

drop trigger if exists prompt_rounds_v2_write_guard on public.prompt_rounds;
create trigger prompt_rounds_v2_write_guard before insert or update or delete on public.prompt_rounds
for each row execute function private.joyheart_v2_write_guard();
drop trigger if exists prompt_responses_v2_write_guard on public.prompt_responses;
create trigger prompt_responses_v2_write_guard before insert or update or delete on public.prompt_responses
for each row execute function private.joyheart_v2_write_guard();
drop trigger if exists call_permissions_v2_write_guard on public.conversation_call_permissions;
create trigger call_permissions_v2_write_guard before insert or update or delete on public.conversation_call_permissions
for each row execute function private.joyheart_v2_write_guard();
drop trigger if exists call_sessions_v2_write_guard on public.call_sessions;
create trigger call_sessions_v2_write_guard before insert or update or delete on public.call_sessions
for each row execute function private.joyheart_v2_write_guard();
drop trigger if exists voice_notes_v2_write_guard on public.conversation_voice_notes;
create trigger voice_notes_v2_write_guard before insert or update or delete on public.conversation_voice_notes
for each row execute function private.joyheart_v2_write_guard();

create or replace function private.joyheart_submit_prompt_response(
  p_round_id uuid, p_response text, p_submit boolean
) returns boolean
language plpgsql security definer set search_path = ''
as $$
declare
  v_actor uuid := (select auth.uid());
  v_round public.prompt_rounds%rowtype;
  v_pair record;
  v_clean text := btrim(coalesce(p_response, ''));
  v_count integer;
begin
  select * into v_round from public.prompt_rounds where id = p_round_id;
  if v_round.id is null then raise exception 'Prompt round unavailable' using errcode = '42501'; end if;
  select * into v_pair from private.joyheart_lock_v2_conversation(v_round.conversation_id);
  select * into v_round from public.prompt_rounds where id = p_round_id for update;
  if v_pair.match_id <> v_round.match_id or v_round.status <> 'answering' then
    raise exception 'Prompt round unavailable' using errcode = '42501';
  end if;
  if char_length(v_clean) not between 1 and 2000 then
    raise exception 'Response must be between 1 and 2000 characters' using errcode = '22023';
  end if;
  if exists (
    select 1 from public.prompt_responses existing
    where existing.round_id = p_round_id
      and existing.sender_id = v_actor
      and existing.submitted_at is not null
  ) then
    raise exception 'Your response has already been submitted' using errcode = '42501';
  end if;
  perform set_config('joyheart.v2_rpc_write', 'on', true);
  insert into public.prompt_responses(round_id, sender_id, response_body, submitted_at)
  values (p_round_id, v_actor, v_clean, case when p_submit then now() else null end)
  on conflict (round_id, sender_id) do update
    set response_body = excluded.response_body,
        updated_at = now(),
        submitted_at = coalesce(public.prompt_responses.submitted_at, excluded.submitted_at);
  select count(*) into v_count from public.prompt_responses
    where round_id = p_round_id and submitted_at is not null
      and sender_id in (v_pair.member_low, v_pair.member_high);
  if v_count = 2 then
    perform set_config('joyheart.v2_reveal_write', 'on', true);
    update public.prompt_rounds set status = 'revealed', revealed_at = now(),
      completed_at = now(), updated_at = now() where id = p_round_id and status = 'answering';
  end if;
  return v_count = 2;
end;
$$;

-- Read state for the prompt UI. The partner response is returned only
-- after both participants have submitted; the underlying table RLS applies too.
create or replace function private.joyheart_get_prompt_round_state(p_round_id uuid)
returns table(
  round_id uuid, mode text, prompt_id uuid, status text, revealed_at timestamptz,
  own_response text, own_submitted_at timestamptz,
  partner_response text, partner_submitted_at timestamptz
)
language plpgsql stable security definer set search_path = ''
as $$
declare v_round public.prompt_rounds%rowtype; v_pair record; v_actor uuid := (select auth.uid());
begin
  select * into v_round from public.prompt_rounds where id = p_round_id;
  if v_round.id is null then raise exception 'Prompt round unavailable' using errcode = '42501'; end if;
  select * into v_pair from private.joyheart_require_v2_conversation(v_round.conversation_id);
  if v_pair.match_id <> v_round.match_id then
    raise exception 'Prompt round unavailable' using errcode = '42501';
  end if;
  return query
    select v_round.id, v_round.mode, v_round.prompt_id, v_round.status, v_round.revealed_at,
      own.response_body, own.submitted_at,
      case when reveal.both_submitted then partner.response_body else null end,
      case when reveal.both_submitted then partner.submitted_at else null end
    from (select 1) seed
    left join public.prompt_responses own
      on own.round_id = v_round.id and own.sender_id = v_actor
    left join public.prompt_responses partner
      on partner.round_id = v_round.id and partner.sender_id =
        case when v_actor = v_pair.member_low then v_pair.member_high else v_pair.member_low end
    cross join lateral (
      select count(*) = 2 as both_submitted
      from public.prompt_responses submitted
      where submitted.round_id = v_round.id
        and submitted.submitted_at is not null
        and submitted.sender_id in (v_pair.member_low, v_pair.member_high)
    ) reveal;
end;
$$;
alter function private.joyheart_get_prompt_round_state(uuid) owner to postgres;
revoke all on function private.joyheart_get_prompt_round_state(uuid) from public, anon, authenticated;
grant execute on function private.joyheart_get_prompt_round_state(uuid) to authenticated;

create or replace function private.joyheart_begin_prompt_round(
  p_conversation_id uuid, p_mode text, p_prompt_id uuid default null
) returns uuid
language plpgsql security definer set search_path = ''
as $$
declare v_pair record; v_id uuid;
begin
  select * into v_pair from private.joyheart_lock_v2_conversation(p_conversation_id);
  if p_mode not in ('quick_spark', 'deep_dive') then
    raise exception 'Invalid prompt mode' using errcode = '22023';
  end if;
  if p_prompt_id is not null and not exists (
    select 1 from public.opening_prompts prompt
    where prompt.id = p_prompt_id and prompt.is_active is true and prompt.mode = p_mode
  ) then
    raise exception 'Prompt is not available for this mode' using errcode = '22023';
  end if;
  perform set_config('joyheart.v2_rpc_write', 'on', true);
  update public.prompt_rounds set status = 'skipped', completed_at = now(), updated_at = now()
    where match_id = v_pair.match_id and status = 'answering';
  insert into public.prompt_rounds(match_id, conversation_id, mode, prompt_id, created_by)
    values (v_pair.match_id, p_conversation_id, p_mode, p_prompt_id, (select auth.uid()))
    returning id into v_id;
  return v_id;
end;
$$;

create or replace function private.joyheart_set_call_permission(
  p_conversation_id uuid, p_permission text
) returns text
language plpgsql security definer set search_path = ''
as $$
declare v_pair record; v_actor uuid := (select auth.uid()); v_old text; v_other text;
begin
  select * into v_pair from private.joyheart_lock_v2_conversation(p_conversation_id);
  if p_permission not in ('none', 'audio', 'video') then
    raise exception 'Invalid call permission' using errcode = '22023';
  end if;
  select permission into v_old from public.conversation_call_permissions
    where conversation_id = p_conversation_id and user_id = v_actor for update;
  v_old := coalesce(v_old, 'none');
  -- Consent may always be withdrawn or reduced. Enabling still follows
  -- none -> audio -> video; a member can move video -> audio -> none.
  if not (
    p_permission = 'none'
    or (v_old = 'none' and p_permission = 'audio')
    or (v_old = 'audio' and p_permission in ('audio', 'video'))
    or (v_old = 'video' and p_permission in ('audio', 'video'))
  ) then
    raise exception 'Call permission must follow the consent progression' using errcode = '22023';
  end if;
  perform set_config('joyheart.v2_rpc_write', 'on', true);
  insert into public.conversation_call_permissions(conversation_id, user_id, permission)
    values (p_conversation_id, v_actor, p_permission)
  on conflict (conversation_id, user_id) do update
    set permission = excluded.permission, updated_at = now();
  select permission into v_other from public.conversation_call_permissions
    where conversation_id = p_conversation_id and user_id <> v_actor;
  if p_permission = 'video' and v_other = 'video' then return 'video';
  elsif p_permission in ('audio', 'video') and v_other in ('audio', 'video') then return 'audio';
  else return 'none';
  end if;
end;
$$;

create or replace function private.joyheart_create_call_session(
  p_conversation_id uuid, p_call_type text
) returns uuid
language plpgsql security definer set search_path = ''
as $$
declare v_pair record; v_actor uuid := (select auth.uid()); v_callee uuid; v_permission boolean; v_id uuid;
begin
  select * into v_pair from private.joyheart_lock_v2_conversation(p_conversation_id);
  if p_call_type not in ('audio', 'video') then raise exception 'Invalid call type' using errcode = '22023'; end if;
  select user_id into v_callee from public.conversation_call_permissions
    where conversation_id = p_conversation_id and user_id <> v_actor;
  select case when p_call_type = 'video' then
      (select count(*) = 2 from public.conversation_call_permissions
       where conversation_id = p_conversation_id and permission = 'video')
    else
      (select count(*) = 2 from public.conversation_call_permissions
       where conversation_id = p_conversation_id and permission in ('audio', 'video'))
    end into v_permission;
  if v_callee is null or not coalesce(v_permission, false) then
    raise exception 'Both members must enable this call type' using errcode = '42501';
  end if;
  perform set_config('joyheart.v2_rpc_write', 'on', true);
  insert into public.call_sessions(conversation_id, caller_id, callee_id, call_type)
    values (p_conversation_id, v_actor, v_callee, p_call_type) returning id into v_id;
  return v_id;
end;
$$;

create or replace function private.joyheart_transition_call_session(
  p_session_id uuid, p_status text
) returns void
language plpgsql security definer set search_path = ''
as $$
declare v_session public.call_sessions%rowtype; v_pair record; v_conversation_id uuid; v_actor uuid := (select auth.uid());
begin
  select conversation_id into v_conversation_id
    from public.call_sessions where id = p_session_id;
  if v_conversation_id is null then raise exception 'Call session unavailable' using errcode = '42501'; end if;
  select * into v_pair from private.joyheart_lock_v2_conversation(v_conversation_id);
  select * into v_session from public.call_sessions
    where id = p_session_id and conversation_id = v_conversation_id for update;
  if v_session.id is null then raise exception 'Call session unavailable' using errcode = '42501'; end if;
  if v_actor not in (v_session.caller_id, v_session.callee_id)
     or not ((v_session.status = 'ringing' and p_status in ('active', 'rejected', 'missed'))
          or (v_session.status = 'active' and p_status = 'ended')) then
    raise exception 'Invalid call-session transition' using errcode = '42501';
  end if;
  if p_status in ('active', 'rejected', 'missed') and v_actor <> v_session.callee_id then
    raise exception 'Only the invited member can answer the call' using errcode = '42501';
  end if;
  perform set_config('joyheart.v2_rpc_write', 'on', true);
  update public.call_sessions set status = p_status, updated_at = now(),
    started_at = case when p_status = 'active' then now() else started_at end,
    ended_at = case when p_status in ('ended', 'rejected', 'missed') then now() else ended_at end
  where id = p_session_id;
end;
$$;

-- Public invoker wrappers. Private SECURITY DEFINER functions re-check auth.uid().
create or replace function public.joyheart_get_prompt_round_state(uuid)
returns table(
  round_id uuid, mode text, prompt_id uuid, status text, revealed_at timestamptz,
  own_response text, own_submitted_at timestamptz,
  partner_response text, partner_submitted_at timestamptz
)
language sql security invoker set search_path = ''
as $$ select * from private.joyheart_get_prompt_round_state($1); $$;
create or replace function public.joyheart_begin_prompt_round(uuid, text, uuid default null)
returns uuid language sql security invoker set search_path = ''
as $$ select private.joyheart_begin_prompt_round($1, $2, $3); $$;
create or replace function public.joyheart_submit_prompt_response(uuid, text, boolean)
returns boolean language sql security invoker set search_path = ''
as $$ select private.joyheart_submit_prompt_response($1, $2, $3); $$;
create or replace function public.joyheart_set_call_permission(uuid, text)
returns text language sql security invoker set search_path = ''
as $$ select private.joyheart_set_call_permission($1, $2); $$;
create or replace function public.joyheart_create_call_session(uuid, text)
returns uuid language sql security invoker set search_path = ''
as $$ select private.joyheart_create_call_session($1, $2); $$;
create or replace function public.joyheart_transition_call_session(uuid, text)
returns void language sql security invoker set search_path = ''
as $$ select private.joyheart_transition_call_session($1, $2); $$;

revoke all on function private.joyheart_get_prompt_round_state(uuid) from public, anon, authenticated;
grant execute on function private.joyheart_get_prompt_round_state(uuid) to authenticated;
revoke all on function public.joyheart_get_prompt_round_state(uuid) from public, anon, authenticated;
grant execute on function public.joyheart_get_prompt_round_state(uuid) to authenticated;

revoke all on function private.joyheart_begin_prompt_round(uuid, text, uuid),
  private.joyheart_submit_prompt_response(uuid, text, boolean),
  private.joyheart_set_call_permission(uuid, text),
  private.joyheart_create_call_session(uuid, text),
  private.joyheart_transition_call_session(uuid, text)
  from public, anon, authenticated;
grant execute on function private.joyheart_begin_prompt_round(uuid, text, uuid),
  private.joyheart_submit_prompt_response(uuid, text, boolean),
  private.joyheart_set_call_permission(uuid, text),
  private.joyheart_create_call_session(uuid, text),
  private.joyheart_transition_call_session(uuid, text) to authenticated;

revoke all on function public.joyheart_begin_prompt_round(uuid, text, uuid),
  public.joyheart_submit_prompt_response(uuid, text, boolean),
  public.joyheart_set_call_permission(uuid, text),
  public.joyheart_create_call_session(uuid, text),
  public.joyheart_transition_call_session(uuid, text)
  from public, anon, authenticated;
grant execute on function public.joyheart_begin_prompt_round(uuid, text, uuid),
  public.joyheart_submit_prompt_response(uuid, text, boolean),
  public.joyheart_set_call_permission(uuid, text),
  public.joyheart_create_call_session(uuid, text),
  public.joyheart_transition_call_session(uuid, text) to authenticated;

-- Call sessions remain disabled until server routes enforce the Realtime/TURN
-- environment gate. Permission preference writes are harmless; session creation
-- and transitions are not exposed directly to member clients yet.
revoke execute on function private.joyheart_create_call_session(uuid, text),
  private.joyheart_transition_call_session(uuid, text) from public, anon, authenticated;
revoke execute on function public.joyheart_create_call_session(uuid, text),
  public.joyheart_transition_call_session(uuid, text) from public, anon, authenticated;


-- Voice-note lifecycle. The browser never receives a storage path or storage
-- credentials; it receives only the opaque note id. Every operation checks both
-- established active-conversation helpers and serializes against block actions.
create or replace function private.joyheart_prepare_voice_note_upload(
  p_conversation_id uuid, p_mime_type text, p_byte_size bigint, p_duration_ms integer
) returns table(id uuid, object_path text)
language plpgsql security definer set search_path = ''
as $$
declare v_pair record; v_actor uuid := (select auth.uid()); v_id uuid := gen_random_uuid(); v_path text;
begin
  select * into v_pair from private.joyheart_lock_v2_conversation(p_conversation_id);
  if p_mime_type not in ('audio/webm', 'audio/mp4', 'audio/ogg')
     or p_byte_size not between 1 and 10485760
     or p_duration_ms not between 1 and 120000 then
    raise exception 'Invalid voice note' using errcode = '22023';
  end if;
  v_path := p_conversation_id::text || '/' || v_id::text;
  perform set_config('joyheart.v2_rpc_write', 'on', true);
  insert into public.conversation_voice_notes(id, conversation_id, sender_id, object_path, mime_type, byte_size, duration_ms)
  values (v_id, p_conversation_id, v_actor, v_path, p_mime_type, p_byte_size, p_duration_ms);
  return query select v_id, v_path;
end;
$$;

create or replace function private.joyheart_complete_voice_note_upload(p_voice_note_id uuid)
returns void language plpgsql security definer set search_path = ''
as $$
declare
  v_note public.conversation_voice_notes%rowtype;
  v_conversation_id uuid;
begin
  select conversation_id into v_conversation_id
    from public.conversation_voice_notes where id = p_voice_note_id;
  if v_conversation_id is null then
    raise exception 'Voice note unavailable' using errcode = '42501';
  end if;
  perform private.joyheart_lock_v2_conversation(v_conversation_id);
  select * into v_note from public.conversation_voice_notes
    where id = p_voice_note_id and conversation_id = v_conversation_id for update;
  if v_note.id is null or v_note.sender_id <> (select auth.uid())
     or v_note.deleted_at is not null or v_note.upload_complete then
    raise exception 'Voice note unavailable' using errcode = '42501';
  end if;
  if not exists (
    select 1 from storage.objects
    where bucket_id = 'joyheart-private-voice-notes' and name = v_note.object_path
  ) then
    raise exception 'Voice note object is not stored' using errcode = '23514';
  end if;
  perform set_config('joyheart.v2_rpc_write', 'on', true);
  update public.conversation_voice_notes set upload_complete = true
    where id = p_voice_note_id and upload_complete = false;
  if not found then raise exception 'Voice note unavailable' using errcode = '42501'; end if;
end;
$$;

create or replace function private.joyheart_abandon_voice_note_upload(p_voice_note_id uuid)
returns void language plpgsql security definer set search_path = ''
as $$
declare
  v_note public.conversation_voice_notes%rowtype;
  v_conversation_id uuid;
begin
  select conversation_id into v_conversation_id
    from public.conversation_voice_notes where id = p_voice_note_id;
  if v_conversation_id is null then return; end if;
  perform private.joyheart_lock_v2_conversation(v_conversation_id);
  select * into v_note from public.conversation_voice_notes
    where id = p_voice_note_id and conversation_id = v_conversation_id for update;
  if v_note.id is null or v_note.sender_id <> (select auth.uid()) then return; end if;
  perform set_config('joyheart.v2_rpc_write', 'on', true);
  update public.conversation_voice_notes set deleted_at = coalesce(deleted_at, now())
    where id = p_voice_note_id and deleted_at is null and upload_complete = false;
end;
$$;

create or replace function private.joyheart_authorize_voice_note(p_voice_note_id uuid)
returns table(object_path text, mime_type text)
language plpgsql stable security definer set search_path = ''
as $$
declare v_note public.conversation_voice_notes%rowtype;
begin
  select * into v_note from public.conversation_voice_notes
    where id = p_voice_note_id and deleted_at is null and upload_complete;
  if v_note.id is null or not private.joyheart_member_in_active_conversation(v_note.conversation_id)
     or not exists (select 1 from private.joyheart_active_conversation_pair(v_note.conversation_id, (select auth.uid()))) then
    raise exception 'Voice note unavailable' using errcode = '42501';
  end if;
  return query select v_note.object_path, v_note.mime_type;
end;
$$;

create or replace function private.joyheart_authorize_voice_note_delete(p_voice_note_id uuid)
returns table(object_path text)
language plpgsql security definer set search_path = ''
as $$
declare v_note public.conversation_voice_notes%rowtype;
begin
  select * into v_note from public.conversation_voice_notes where id = p_voice_note_id;
  if v_note.id is null or v_note.sender_id <> (select auth.uid()) or v_note.deleted_at is not null then
    raise exception 'Voice note unavailable' using errcode = '42501';
  end if;
  perform private.joyheart_lock_v2_conversation(v_note.conversation_id);
  return query select v_note.object_path;
end;
$$;

create or replace function private.joyheart_delete_voice_note(p_voice_note_id uuid)
returns void language plpgsql security definer set search_path = ''
as $$
declare v_note public.conversation_voice_notes%rowtype; v_conversation_id uuid;
begin
  select conversation_id into v_conversation_id
    from public.conversation_voice_notes where id = p_voice_note_id;
  if v_conversation_id is null then
    raise exception 'Voice note unavailable' using errcode = '42501';
  end if;
  perform private.joyheart_lock_v2_conversation(v_conversation_id);
  select * into v_note from public.conversation_voice_notes
    where id = p_voice_note_id and conversation_id = v_conversation_id for update;
  if v_note.id is null or v_note.sender_id <> (select auth.uid()) or v_note.deleted_at is not null then
    raise exception 'Voice note unavailable' using errcode = '42501';
  end if;
  perform set_config('joyheart.v2_rpc_write', 'on', true);
  update public.conversation_voice_notes set deleted_at = now() where id = p_voice_note_id;
end;
$$;

create or replace function public.joyheart_prepare_voice_note_upload(uuid, text, bigint, integer)
returns table(id uuid, object_path text) language sql security invoker set search_path = ''
as $$ select * from private.joyheart_prepare_voice_note_upload($1, $2, $3, $4); $$;
create or replace function public.joyheart_complete_voice_note_upload(uuid)
returns void language sql security invoker set search_path = ''
as $$ select private.joyheart_complete_voice_note_upload($1); $$;
create or replace function public.joyheart_abandon_voice_note_upload(uuid)
returns void language sql security invoker set search_path = ''
as $$ select private.joyheart_abandon_voice_note_upload($1); $$;
create or replace function public.joyheart_authorize_voice_note(uuid)
returns table(object_path text, mime_type text) language sql security invoker set search_path = ''
as $$ select * from private.joyheart_authorize_voice_note($1); $$;
create or replace function public.joyheart_authorize_voice_note_delete(uuid)
returns table(object_path text) language sql security invoker set search_path = ''
as $$ select * from private.joyheart_authorize_voice_note_delete($1); $$;
create or replace function public.joyheart_delete_voice_note(uuid)
returns void language sql security invoker set search_path = ''
as $$ select private.joyheart_delete_voice_note($1); $$;

-- Trusted Worker lifecycle: these RPCs accept an explicit actor only because
-- execution is restricted to service_role and the service key exists only in the
-- server Worker. The route must obtain actor_id from verified Supabase auth, never
-- from request fields. Authorization is re-evaluated against the block-aware pair
-- helper while holding the same pair advisory lock used by member write paths.
create or replace function private.joyheart_server_voice_pair(
  p_conversation_id uuid, p_actor_id uuid
) returns table(match_id uuid, member_low uuid, member_high uuid)
language plpgsql volatile security definer set search_path = ''
as $voice$
declare v_pair record;
begin
  if p_actor_id is null then
    raise exception 'Conversation is unavailable' using errcode = '42501';
  end if;
  select * into v_pair
  from private.joyheart_active_conversation_pair(p_conversation_id, p_actor_id);
  if not found or v_pair.match_id is null then
    raise exception 'Conversation is unavailable' using errcode = '42501';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(v_pair.member_low::text || ':' || v_pair.member_high::text, 481516)
  );
  return query
    select pair.match_id, pair.member_low, pair.member_high
    from private.joyheart_active_conversation_pair(p_conversation_id, p_actor_id) pair;
  if not found then
    raise exception 'Conversation is unavailable' using errcode = '42501';
  end if;
end;
$voice$;
alter function private.joyheart_server_voice_pair(uuid,uuid) owner to postgres;

create or replace function private.joyheart_server_prepare_voice_note_upload(
  p_conversation_id uuid, p_actor_id uuid, p_mime_type text,
  p_byte_size bigint, p_duration_ms integer
) returns table(id uuid, object_path text)
language plpgsql volatile security definer set search_path = ''
as $voice$
declare v_pair record; v_id uuid := gen_random_uuid(); v_path text;
begin
  select * into v_pair from private.joyheart_server_voice_pair(p_conversation_id,p_actor_id);
  if p_mime_type not in ('audio/webm','audio/mp4','audio/ogg')
     or p_byte_size not between 1 and 10485760
     or p_duration_ms not between 1 and 120000 then
    raise exception 'Invalid voice note' using errcode = '22023';
  end if;
  v_path := p_conversation_id::text || '/' || v_id::text;
  perform set_config('joyheart.v2_rpc_write','on',true);
  insert into public.conversation_voice_notes(
    id,conversation_id,sender_id,object_path,mime_type,byte_size,duration_ms
  ) values (v_id,p_conversation_id,p_actor_id,v_path,p_mime_type,p_byte_size,p_duration_ms);
  return query select v_id,v_path;
end;
$voice$;
alter function private.joyheart_server_prepare_voice_note_upload(uuid,uuid,text,bigint,integer) owner to postgres;

create or replace function private.joyheart_server_complete_voice_note_upload(
  p_voice_note_id uuid, p_actor_id uuid
) returns void
language plpgsql volatile security definer set search_path = ''
as $voice$
declare v_note public.conversation_voice_notes%rowtype;
begin
  select * into v_note from public.conversation_voice_notes
    where id=p_voice_note_id and sender_id=p_actor_id and deleted_at is null and upload_complete=false;
  if not found then raise exception 'Voice note unavailable' using errcode = '42501'; end if;
  perform private.joyheart_server_voice_pair(v_note.conversation_id,p_actor_id);
  perform 1 from public.conversation_voice_notes where id=p_voice_note_id for update;
  if not exists (select 1 from storage.objects
    where bucket_id='joyheart-private-voice-notes' and name=v_note.object_path) then
    raise exception 'Voice note object is not stored' using errcode = '23514';
  end if;
  perform set_config('joyheart.v2_rpc_write','on',true);
  update public.conversation_voice_notes set upload_complete=true
    where id=p_voice_note_id and sender_id=p_actor_id and deleted_at is null and upload_complete=false;
  if not found then raise exception 'Voice note unavailable' using errcode = '42501'; end if;
end;
$voice$;
alter function private.joyheart_server_complete_voice_note_upload(uuid,uuid) owner to postgres;

create or replace function private.joyheart_server_abandon_voice_note_upload(
  p_voice_note_id uuid, p_actor_id uuid
) returns void
language plpgsql volatile security definer set search_path = ''
as $voice$
declare v_note public.conversation_voice_notes%rowtype;
begin
  select * into v_note from public.conversation_voice_notes
    where id=p_voice_note_id and sender_id=p_actor_id and upload_complete=false;
  if not found then return; end if;
  perform private.joyheart_server_voice_pair(v_note.conversation_id,p_actor_id);
  perform set_config('joyheart.v2_rpc_write','on',true);
  update public.conversation_voice_notes set deleted_at=coalesce(deleted_at,now())
    where id=p_voice_note_id and sender_id=p_actor_id and upload_complete=false and deleted_at is null;
end;
$voice$;
alter function private.joyheart_server_abandon_voice_note_upload(uuid,uuid) owner to postgres;

revoke all on function private.joyheart_server_voice_pair(uuid,uuid),
  private.joyheart_server_prepare_voice_note_upload(uuid,uuid,text,bigint,integer),
  private.joyheart_server_complete_voice_note_upload(uuid,uuid),
  private.joyheart_server_abandon_voice_note_upload(uuid,uuid)
  from public,anon,authenticated;
grant execute on function private.joyheart_server_prepare_voice_note_upload(uuid,uuid,text,bigint,integer),
  private.joyheart_server_complete_voice_note_upload(uuid,uuid),
  private.joyheart_server_abandon_voice_note_upload(uuid,uuid) to service_role;
grant execute on function private.joyheart_server_voice_pair(uuid,uuid) to service_role;

create or replace function public.joyheart_server_prepare_voice_note_upload(
  uuid, uuid, text, bigint, integer
) returns table(id uuid, object_path text)
language sql security invoker set search_path = ''
as $voice$ select * from private.joyheart_server_prepare_voice_note_upload($1,$2,$3,$4,$5); $voice$;
create or replace function public.joyheart_server_complete_voice_note_upload(uuid,uuid)
returns void language sql security invoker set search_path = ''
as $voice$ select private.joyheart_server_complete_voice_note_upload($1,$2); $voice$;
create or replace function public.joyheart_server_abandon_voice_note_upload(uuid,uuid)
returns void language sql security invoker set search_path = ''
as $voice$ select private.joyheart_server_abandon_voice_note_upload($1,$2); $voice$;
revoke all on function public.joyheart_server_prepare_voice_note_upload(uuid,uuid,text,bigint,integer),
  public.joyheart_server_complete_voice_note_upload(uuid,uuid),
  public.joyheart_server_abandon_voice_note_upload(uuid,uuid) from public,anon,authenticated;
grant execute on function public.joyheart_server_prepare_voice_note_upload(uuid,uuid,text,bigint,integer),
  public.joyheart_server_complete_voice_note_upload(uuid,uuid),
  public.joyheart_server_abandon_voice_note_upload(uuid,uuid) to service_role;

create or replace function public.joyheart_server_prepare_voice_note_upload(
  uuid, uuid, text, bigint, integer
) returns table(id uuid, object_path text)
language sql security invoker set search_path = ''
as $voice$ select * from private.joyheart_server_prepare_voice_note_upload($1,$2,$3,$4,$5); $voice$;
create or replace function public.joyheart_server_complete_voice_note_upload(uuid,uuid)
returns void language sql security invoker set search_path = ''
as $voice$ select private.joyheart_server_complete_voice_note_upload($1,$2); $voice$;
create or replace function public.joyheart_server_abandon_voice_note_upload(uuid,uuid)
returns void language sql security invoker set search_path = ''
as $voice$ select private.joyheart_server_abandon_voice_note_upload($1,$2); $voice$;
revoke all on function public.joyheart_server_prepare_voice_note_upload(uuid,uuid,text,bigint,integer),
  public.joyheart_server_complete_voice_note_upload(uuid,uuid),
  public.joyheart_server_abandon_voice_note_upload(uuid,uuid) from public,anon,authenticated;
grant execute on function public.joyheart_server_prepare_voice_note_upload(uuid,uuid,text,bigint,integer),
  public.joyheart_server_complete_voice_note_upload(uuid,uuid),
  public.joyheart_server_abandon_voice_note_upload(uuid,uuid) to service_role;

-- Upload preparation/completion remains unavailable until trusted duration
-- validation is implemented. Playback authorization and deletion remain callable
-- by the verified member routes; those functions independently check auth.uid(),
-- active membership, and the existing block-aware conversation helpers.
revoke all on function private.joyheart_prepare_voice_note_upload(uuid,text,bigint,integer),
  private.joyheart_complete_voice_note_upload(uuid), private.joyheart_abandon_voice_note_upload(uuid)
  from public, anon, authenticated, service_role;
revoke all on function public.joyheart_prepare_voice_note_upload(uuid,text,bigint,integer),
  public.joyheart_complete_voice_note_upload(uuid), public.joyheart_abandon_voice_note_upload(uuid)
  from public, anon, authenticated, service_role;
revoke all on function private.joyheart_authorize_voice_note(uuid),
  private.joyheart_authorize_voice_note_delete(uuid), private.joyheart_delete_voice_note(uuid)
  from public, anon;
grant execute on function private.joyheart_authorize_voice_note(uuid),
  private.joyheart_authorize_voice_note_delete(uuid), private.joyheart_delete_voice_note(uuid)
  to authenticated;
revoke all on function public.joyheart_authorize_voice_note(uuid),
  public.joyheart_authorize_voice_note_delete(uuid), public.joyheart_delete_voice_note(uuid)
  from public, anon;
grant execute on function public.joyheart_authorize_voice_note(uuid),
  public.joyheart_authorize_voice_note_delete(uuid), public.joyheart_delete_voice_note(uuid)
  to authenticated;


commit;

-- REVIEW ITEMS BEFORE APPROVAL/APPLICATION:
-- 1. Validate this complete migration with a PostgreSQL parser and a disposable
--    database matching the production schema/extensions; static checks are insufficient.
-- 2. Voice-note HTTP upload currently fails closed. Voice-note RPCs are service_role
--    only until a trusted server-side parser validates actual encoded duration.
-- 3. Confirm Cloudflare Worker compatibility before selecting an audio parser.
-- 4. Call-session creation and transitions remain revoked from member clients. Keep
--    calls disabled until a server route enforces the Realtime/TURN environment gate.
-- 5. Run integration tests for anon denial, cross-user access, block races, two-step
--    reveal, mutual permissions, call transitions, and private storage authorization.
-- 6. Reconcile with the current main schema immediately before approval. This draft
--    has not been applied to any database.
