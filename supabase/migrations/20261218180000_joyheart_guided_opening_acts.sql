-- Guided Opening Acts. Do not apply to production until the pair-lock reconciliation is reviewed.
-- Private answers stay out of public.messages. Discovery flags are not changed.
-- Response text is not added to Supabase Realtime. Clients poll an authenticated function.
-- Lock order for every opening change: pair advisory lock, then profile_matches, then the opening row.
-- The key is hashtextextended(member_low::text || ':' || member_high::text, 481516).
-- 20261218170000 must install that lock on block and message edit before this file.
-- The original block function does not take it, and no profile_blocks or profile_matches trigger does either.
-- Unmatch locks only the match row and must not take this advisory lock afterwards.

do $$
declare
  v_block text;
  v_edit text;
begin
  if to_regprocedure('private.joyheart_block_member(uuid)') is not null then
    v_block := pg_catalog.lower(pg_catalog.pg_get_functiondef('private.joyheart_block_member(uuid)'::regprocedure));
    if pg_catalog.strpos(v_block, 'pg_advisory_xact_lock') = 0
       or pg_catalog.strpos(v_block, '481516') = 0
       or pg_catalog.strpos(v_block, 'pg_advisory_xact_lock') > pg_catalog.strpos(v_block, 'insert into public.profile_blocks') then
      raise exception 'private.joyheart_block_member is missing the pair advisory lock';
    end if;
  end if;
  if to_regprocedure('private.joyheart_edit_message(uuid,text)') is not null then
    v_edit := pg_catalog.lower(pg_catalog.pg_get_functiondef('private.joyheart_edit_message(uuid,text)'::regprocedure));
    if pg_catalog.strpos(v_edit, 'pg_advisory_xact_lock') = 0
       or pg_catalog.strpos(v_edit, '481516') = 0
       or pg_catalog.strpos(v_edit, 'pg_advisory_xact_lock') > pg_catalog.strpos(v_edit, 'for update of m') then
      raise exception 'private.joyheart_edit_message is missing the pair advisory lock before the match row';
    end if;
  end if;
end
$$;

create table if not exists public.opening_prompts (
  id uuid primary key default gen_random_uuid(),
  category text not null check (category in ('personality', 'lifestyle', 'interests', 'values', 'communication', 'family', 'future', 'romance', 'growth', 'compatibility')),
  mode text not null check (mode in ('quick_spark', 'deep_dive')),
  title text not null check (char_length(btrim(title)) between 3 and 80),
  question text not null check (char_length(btrim(question)) between 10 and 400),
  explanation text check (explanation is null or char_length(btrim(explanation)) between 1 and 400),
  follow_up text check (follow_up is null or char_length(btrim(follow_up)) between 1 and 240),
  intimacy_level text not null check (intimacy_level in ('light', 'steady', 'deeper')),
  estimated_minutes integer not null check (estimated_minutes between 1 and 30),
  is_active boolean not null default false,
  sort_order integer not null default 100,
  created_at timestamptz not null default pg_catalog.now(),
  updated_at timestamptz not null default pg_catalog.now()
);

create table if not exists public.match_openings (
  id uuid primary key default gen_random_uuid(),
  match_id uuid not null references public.profile_matches(id) on delete cascade,
  conversation_id uuid not null references public.conversations(id) on delete cascade,
  mode text not null check (mode in ('quick_spark', 'deep_dive')),
  status text not null check (status in ('choosing', 'answering', 'revealed', 'skipped', 'exited')),
  prompt_id uuid references public.opening_prompts(id),
  created_by uuid not null references auth.users(id),
  created_at timestamptz not null default pg_catalog.now(),
  updated_at timestamptz not null default pg_catalog.now(),
  revealed_at timestamptz,
  completed_at timestamptz,
  constraint match_openings_reveal_pair check (
    (status = 'revealed' and revealed_at is not null)
    or (status <> 'revealed' and revealed_at is null)
  )
);

create unique index if not exists match_openings_one_open_session
  on public.match_openings (match_id)
  where status in ('choosing', 'answering');

create index if not exists match_openings_conversation_idx
  on public.match_openings (conversation_id, created_at desc);

create table if not exists public.match_opening_responses (
  id uuid primary key default gen_random_uuid(),
  opening_id uuid not null references public.match_openings(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  answer_body text not null check (char_length(btrim(answer_body)) between 1 and 2000),
  created_at timestamptz not null default pg_catalog.now(),
  updated_at timestamptz not null default pg_catalog.now(),
  submitted_at timestamptz,
  unique (opening_id, user_id)
);

alter table public.opening_prompts enable row level security;
alter table public.opening_prompts force row level security;
alter table public.match_openings enable row level security;
alter table public.match_openings force row level security;
alter table public.match_opening_responses enable row level security;
alter table public.match_opening_responses force row level security;

revoke all on public.opening_prompts, public.match_openings, public.match_opening_responses from public, anon, authenticated;
grant select on public.opening_prompts, public.match_openings, public.match_opening_responses to authenticated;

drop policy if exists opening_prompts_read_active on public.opening_prompts;
create policy opening_prompts_read_active
  on public.opening_prompts for select to authenticated
  using (
    is_active = true
    or exists (
      select 1
      from public.match_openings opening
      where opening.prompt_id = opening_prompts.id
        and private.joyheart_member_in_active_conversation(opening.conversation_id)
    )
  );

drop policy if exists opening_prompts_staff_read on public.opening_prompts;
create policy opening_prompts_staff_read
  on public.opening_prompts for select to authenticated
  using (public.joyheart_current_staff_role() in ('moderator', 'admin', 'super_admin'));

drop policy if exists match_openings_participant_read on public.match_openings;
create policy match_openings_participant_read
  on public.match_openings for select to authenticated
  using (private.joyheart_member_in_active_conversation(conversation_id));

drop policy if exists match_opening_responses_private_read on public.match_opening_responses;
create policy match_opening_responses_private_read
  on public.match_opening_responses for select to authenticated
  using (
    exists (
      select 1
      from public.match_openings opening
      where opening.id = match_opening_responses.opening_id
        and private.joyheart_member_in_active_conversation(opening.conversation_id)
        and (
          match_opening_responses.user_id = (select auth.uid())
          or opening.revealed_at is not null
        )
    )
  );

create or replace function private.joyheart_opening_guard()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_table_name = 'match_openings' and pg_catalog.current_setting('joyheart.opening_write', true) is distinct from 'on' then
    raise exception 'This opening cannot be changed directly.' using errcode = '42501';
  end if;
  if not exists (
    select 1 from public.conversations conversation
    where conversation.id = new.conversation_id and conversation.match_id = new.match_id
  ) then
    raise exception 'This opening is not available.' using errcode = '42501';
  end if;
  return new;
end;
$$;

alter function private.joyheart_opening_guard() owner to postgres;
revoke all on function private.joyheart_opening_guard() from public, anon, authenticated;

drop trigger if exists match_openings_guard on public.match_openings;
create trigger match_openings_guard
  before insert or update on public.match_openings
  for each row execute function private.joyheart_opening_guard();

create or replace function private.joyheart_opening_response_guard()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if pg_catalog.current_setting('joyheart.opening_write', true) is distinct from 'on' then
    raise exception 'This answer cannot be changed directly.' using errcode = '42501';
  end if;
  if new.user_id is distinct from (select auth.uid()) then
    raise exception 'This answer cannot be changed directly.' using errcode = '42501';
  end if;
  if tg_op = 'UPDATE' and new.user_id is distinct from old.user_id then
    raise exception 'This answer cannot be changed directly.' using errcode = '42501';
  end if;
  return new;
end;
$$;

alter function private.joyheart_opening_response_guard() owner to postgres;
revoke all on function private.joyheart_opening_response_guard() from public, anon, authenticated;

drop trigger if exists match_opening_responses_guard on public.match_opening_responses;
create trigger match_opening_responses_guard
  before insert or update on public.match_opening_responses
  for each row execute function private.joyheart_opening_response_guard();

create or replace function private.joyheart_require_opening_member(p_opening_id uuid)
returns public.match_openings
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_actor uuid := (select auth.uid());
  v_opening public.match_openings%rowtype;
begin
  if v_actor is null then
    raise exception 'This opening is not available.' using errcode = '42501';
  end if;
  select * into v_opening from public.match_openings where id = p_opening_id;
  if v_opening.id is null or not private.joyheart_member_in_active_conversation(v_opening.conversation_id) then
    raise exception 'This opening is not available.' using errcode = '42501';
  end if;
  return v_opening;
end;
$$;

alter function private.joyheart_require_opening_member(uuid) owner to postgres;
revoke all on function private.joyheart_require_opening_member(uuid) from public, anon, authenticated;

-- Serialize with block and message edit before taking the match row.
-- Callers lock match_openings only after this returns.
create or replace function private.joyheart_lock_match_for_opening(p_match_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_low uuid;
  v_high uuid;
begin
  select member_low, member_high into v_low, v_high
  from public.profile_matches
  where id = p_match_id;
  if v_low is null or v_high is null then
    raise exception 'This opening is not available.' using errcode = '42501';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(v_low::text || ':' || v_high::text, 481516));
  perform 1 from public.profile_matches where id = p_match_id for update;
  if not found then
    raise exception 'This opening is not available.' using errcode = '42501';
  end if;
end;
$$;

alter function private.joyheart_lock_match_for_opening(uuid) owner to postgres;
revoke all on function private.joyheart_lock_match_for_opening(uuid) from public, anon, authenticated;

create or replace function private.joyheart_begin_opening(p_conversation_id uuid, p_mode text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := (select auth.uid());
  v_match uuid;
  v_opening uuid;
begin
  if v_actor is null or p_mode not in ('quick_spark', 'deep_dive') or not private.joyheart_member_in_active_conversation(p_conversation_id) then
    raise exception 'This opening is not available.' using errcode = '42501';
  end if;
  perform pg_catalog.set_config('joyheart.opening_write', 'on', true);
  select match_id into v_match from public.conversations where id = p_conversation_id;
  perform private.joyheart_lock_match_for_opening(v_match);
  if not private.joyheart_member_in_active_conversation(p_conversation_id) then
    raise exception 'This opening is not available.' using errcode = '42501';
  end if;
  update public.match_openings
  set status = 'skipped', completed_at = pg_catalog.now(), updated_at = pg_catalog.now()
  where match_id = v_match and status in ('choosing', 'answering');
  insert into public.match_openings (match_id, conversation_id, mode, status, created_by)
  values (v_match, p_conversation_id, p_mode, 'choosing', v_actor)
  returning id into v_opening;
  return v_opening;
end;
$$;

create or replace function private.joyheart_choose_opening_prompt(p_opening_id uuid, p_prompt_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_match uuid;
  v_opening public.match_openings%rowtype;
begin
  select match_id into v_match from public.match_openings where id = p_opening_id;
  if v_match is null then
    raise exception 'This opening is not available.' using errcode = '42501';
  end if;
  perform private.joyheart_lock_match_for_opening(v_match);
  select * into v_opening from public.match_openings where id = p_opening_id for update;
  v_opening := private.joyheart_require_opening_member(p_opening_id);
  if v_opening.status <> 'choosing' or v_opening.revealed_at is not null or v_opening.match_id <> v_match then
    raise exception 'This opening is not available.' using errcode = '42501';
  end if;
  if not exists (
    select 1 from public.opening_prompts prompt
    where prompt.id = p_prompt_id and prompt.is_active is true and prompt.mode = v_opening.mode
  ) then
    raise exception 'This opening is not available.' using errcode = '42501';
  end if;
  perform pg_catalog.set_config('joyheart.opening_write', 'on', true);
  update public.match_openings
  set prompt_id = p_prompt_id, status = 'answering', updated_at = pg_catalog.now()
  where id = p_opening_id and status = 'choosing' and revealed_at is null;
end;
$$;

create or replace function private.joyheart_save_opening_answer(p_opening_id uuid, p_body text, p_submit boolean)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := (select auth.uid());
  v_match uuid;
  v_opening public.match_openings%rowtype;
  v_clean text := pg_catalog.btrim(coalesce(p_body, ''));
  v_limit integer;
begin
  select match_id into v_match from public.match_openings where id = p_opening_id;
  if v_match is null then
    raise exception 'This opening is not available.' using errcode = '42501';
  end if;
  perform private.joyheart_lock_match_for_opening(v_match);
  select * into v_opening from public.match_openings where id = p_opening_id for update;
  v_opening := private.joyheart_require_opening_member(p_opening_id);
  if v_opening.status <> 'answering' or v_opening.revealed_at is not null or v_opening.prompt_id is null or v_opening.match_id <> v_match then
    raise exception 'This opening is not available.' using errcode = '42501';
  end if;
  v_limit := case when v_opening.mode = 'deep_dive' then 2000 else 600 end;
  if pg_catalog.char_length(v_clean) < 1 or pg_catalog.char_length(v_clean) > v_limit then
    raise exception 'Write an answer within the suggested length.' using errcode = '22023';
  end if;
  perform pg_catalog.set_config('joyheart.opening_write', 'on', true);
  insert into public.match_opening_responses as response (opening_id, user_id, answer_body, submitted_at)
  values (p_opening_id, v_actor, v_clean, case when p_submit then pg_catalog.now() else null end)
  on conflict (opening_id, user_id) do update
  set answer_body = excluded.answer_body,
      updated_at = pg_catalog.now(),
      submitted_at = coalesce(response.submitted_at, excluded.submitted_at);
end;
$$;

create or replace function private.joyheart_reveal_opening(p_opening_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_match uuid;
  v_opening public.match_openings%rowtype;
  v_low uuid;
  v_high uuid;
  v_ready integer;
begin
  select match_id into v_match from public.match_openings where id = p_opening_id;
  if v_match is null then
    raise exception 'This opening is not ready to reveal.' using errcode = '42501';
  end if;
  perform private.joyheart_lock_match_for_opening(v_match);
  select * into v_opening from public.match_openings where id = p_opening_id for update;
  if v_opening.id is null or v_opening.match_id <> v_match then
    raise exception 'This opening is not ready to reveal.' using errcode = '42501';
  end if;
  select member_low, member_high into v_low, v_high
  from public.profile_matches where id = v_opening.match_id;
  if not private.joyheart_member_in_active_conversation(v_opening.conversation_id) then
    raise exception 'This opening is not ready to reveal.' using errcode = '42501';
  end if;
  if v_opening.status = 'revealed' and v_opening.revealed_at is not null then
    return (
      select pg_catalog.jsonb_build_object(
        'id', v_opening.id,
        'status', 'revealed',
        'answers', pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('user_id', response.user_id, 'answer_body', response.answer_body))
      )
      from public.match_opening_responses response
      where response.opening_id = v_opening.id and response.submitted_at is not null
    );
  end if;
  select count(*) into v_ready
  from public.match_opening_responses response
  where response.opening_id = v_opening.id
    and response.submitted_at is not null
    and response.user_id in (v_low, v_high);
  if v_opening.status <> 'answering' or v_ready <> 2 then
    raise exception 'This opening is not ready to reveal.' using errcode = '42501';
  end if;
  perform pg_catalog.set_config('joyheart.opening_write', 'on', true);
  update public.match_openings
  set status = 'revealed', revealed_at = pg_catalog.now(), completed_at = pg_catalog.now(), updated_at = pg_catalog.now()
  where id = v_opening.id and status = 'answering' and revealed_at is null;
  return (
    select pg_catalog.jsonb_build_object(
      'id', v_opening.id,
      'status', 'revealed',
      'answers', pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('user_id', response.user_id, 'answer_body', response.answer_body))
    )
    from public.match_opening_responses response
    where response.opening_id = v_opening.id and response.submitted_at is not null
  );
end;
$$;

create or replace function private.joyheart_close_opening(p_opening_id uuid, p_status text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_match uuid;
  v_opening public.match_openings%rowtype;
begin
  if p_status not in ('skipped', 'exited') then
    raise exception 'This opening is not available.' using errcode = '42501';
  end if;
  select match_id into v_match from public.match_openings where id = p_opening_id;
  if v_match is null then
    raise exception 'This opening is not available.' using errcode = '42501';
  end if;
  perform private.joyheart_lock_match_for_opening(v_match);
  select * into v_opening from public.match_openings where id = p_opening_id for update;
  v_opening := private.joyheart_require_opening_member(p_opening_id);
  if v_opening.status not in ('choosing', 'answering') or v_opening.revealed_at is not null or v_opening.match_id <> v_match then
    raise exception 'This opening is not available.' using errcode = '42501';
  end if;
  perform pg_catalog.set_config('joyheart.opening_write', 'on', true);
  update public.match_openings
  set status = p_status, completed_at = pg_catalog.now(), updated_at = pg_catalog.now()
  where id = p_opening_id and revealed_at is null and status in ('choosing', 'answering');
end;
$$;

create or replace function private.joyheart_opening_state(p_conversation_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_actor uuid := (select auth.uid());
begin
  if v_actor is null or not private.joyheart_member_in_active_conversation(p_conversation_id) then
    raise exception 'This opening is not available.' using errcode = '42501';
  end if;
  return coalesce((
    select pg_catalog.jsonb_agg(session order by created_at desc)
    from (
      select pg_catalog.jsonb_build_object(
        'id', opening.id,
        'mode', opening.mode,
        'status', opening.status,
        'created_at', opening.created_at,
        'revealed_at', opening.revealed_at,
        'mine_submitted', exists (
          select 1 from public.match_opening_responses response
          where response.opening_id = opening.id and response.user_id = v_actor and response.submitted_at is not null
        ),
        'partner_submitted', exists (
          select 1 from public.match_opening_responses response
          where response.opening_id = opening.id and response.user_id <> v_actor and response.submitted_at is not null
        ),
        'my_answer', (
          select response.answer_body from public.match_opening_responses response
          where response.opening_id = opening.id and response.user_id = v_actor
        ),
        'partner_answer', case when opening.revealed_at is not null then (
          select response.answer_body from public.match_opening_responses response
          where response.opening_id = opening.id and response.user_id <> v_actor
        ) else null end,
        'prompt', (
          select pg_catalog.jsonb_build_object(
            'id', prompt.id, 'title', prompt.title, 'question', prompt.question,
            'explanation', prompt.explanation, 'follow_up', prompt.follow_up, 'category', prompt.category
          )
          from public.opening_prompts prompt where prompt.id = opening.prompt_id
        )
      ) as session,
      opening.created_at
      from public.match_openings opening
      where opening.conversation_id = p_conversation_id
      order by opening.created_at desc
      limit 20
    ) sessions
  ), '[]'::jsonb);
end;
$$;

create or replace function private.joyheart_save_opening_prompt(
  p_id uuid,
  p_category text,
  p_mode text,
  p_title text,
  p_question text,
  p_explanation text,
  p_follow_up text,
  p_intimacy text,
  p_estimated_minutes integer,
  p_sort_order integer,
  p_active boolean
) returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_role text := private.joyheart_current_staff_role();
  v_existing boolean;
  v_id uuid := coalesce(p_id, gen_random_uuid());
begin
  if v_role is null or v_role = 'moderator' then
    raise exception 'You cannot change opening prompts.' using errcode = '42501';
  end if;
  select is_active into v_existing from public.opening_prompts where id = p_id;
  if v_role <> 'super_admin' and coalesce(p_active, false) is distinct from coalesce(v_existing, false) then
    raise exception 'Only a super admin can change whether a prompt is active.' using errcode = '42501';
  end if;
  insert into public.opening_prompts (
    id, category, mode, title, question, explanation, follow_up, intimacy_level, estimated_minutes, sort_order, is_active
  ) values (
    v_id, btrim(p_category), p_mode, btrim(p_title), btrim(p_question), nullif(btrim(coalesce(p_explanation, '')), ''),
    nullif(btrim(coalesce(p_follow_up, '')), ''), p_intimacy, p_estimated_minutes, p_sort_order, coalesce(p_active, false)
  )
  on conflict (id) do update set
    category = excluded.category,
    mode = excluded.mode,
    title = excluded.title,
    question = excluded.question,
    explanation = excluded.explanation,
    follow_up = excluded.follow_up,
    intimacy_level = excluded.intimacy_level,
    estimated_minutes = excluded.estimated_minutes,
    sort_order = excluded.sort_order,
    is_active = excluded.is_active,
    updated_at = pg_catalog.now();
  return v_id;
end;
$$;

alter function private.joyheart_begin_opening(uuid, text) owner to postgres;
alter function private.joyheart_choose_opening_prompt(uuid, uuid) owner to postgres;
alter function private.joyheart_save_opening_answer(uuid, text, boolean) owner to postgres;
alter function private.joyheart_reveal_opening(uuid) owner to postgres;
alter function private.joyheart_close_opening(uuid, text) owner to postgres;
alter function private.joyheart_opening_state(uuid) owner to postgres;
alter function private.joyheart_save_opening_prompt(uuid, text, text, text, text, text, text, text, integer, integer, boolean) owner to postgres;

revoke all on function private.joyheart_begin_opening(uuid, text) from public, anon;
revoke all on function private.joyheart_choose_opening_prompt(uuid, uuid) from public, anon;
revoke all on function private.joyheart_save_opening_answer(uuid, text, boolean) from public, anon;
revoke all on function private.joyheart_reveal_opening(uuid) from public, anon;
revoke all on function private.joyheart_close_opening(uuid, text) from public, anon;
revoke all on function private.joyheart_opening_state(uuid) from public, anon;
revoke all on function private.joyheart_save_opening_prompt(uuid, text, text, text, text, text, text, text, integer, integer, boolean) from public, anon;
grant execute on function private.joyheart_begin_opening(uuid, text) to authenticated;
grant execute on function private.joyheart_choose_opening_prompt(uuid, uuid) to authenticated;
grant execute on function private.joyheart_save_opening_answer(uuid, text, boolean) to authenticated;
grant execute on function private.joyheart_reveal_opening(uuid) to authenticated;
grant execute on function private.joyheart_close_opening(uuid, text) to authenticated;
grant execute on function private.joyheart_opening_state(uuid) to authenticated;
grant execute on function private.joyheart_save_opening_prompt(uuid, text, text, text, text, text, text, text, integer, integer, boolean) to authenticated;

create or replace function public.joyheart_begin_opening(p_conversation_id uuid, p_mode text)
returns uuid language sql security invoker set search_path = ''
as $$ select private.joyheart_begin_opening(p_conversation_id, p_mode); $$;
create or replace function public.joyheart_choose_opening_prompt(p_opening_id uuid, p_prompt_id uuid)
returns void language sql security invoker set search_path = ''
as $$ select private.joyheart_choose_opening_prompt(p_opening_id, p_prompt_id); $$;
create or replace function public.joyheart_save_opening_answer(p_opening_id uuid, p_body text, p_submit boolean)
returns void language sql security invoker set search_path = ''
as $$ select private.joyheart_save_opening_answer(p_opening_id, p_body, p_submit); $$;
create or replace function public.joyheart_reveal_opening(p_opening_id uuid)
returns jsonb language sql security invoker set search_path = ''
as $$ select private.joyheart_reveal_opening(p_opening_id); $$;
create or replace function public.joyheart_skip_opening(p_opening_id uuid)
returns void language sql security invoker set search_path = ''
as $$ select private.joyheart_close_opening(p_opening_id, 'skipped'); $$;
create or replace function public.joyheart_exit_opening(p_opening_id uuid)
returns void language sql security invoker set search_path = ''
as $$ select private.joyheart_close_opening(p_opening_id, 'exited'); $$;
create or replace function public.joyheart_opening_state(p_conversation_id uuid)
returns jsonb language sql security invoker set search_path = ''
as $$ select private.joyheart_opening_state(p_conversation_id); $$;
create or replace function public.joyheart_save_opening_prompt(p_id uuid, p_category text, p_mode text, p_title text, p_question text, p_explanation text, p_follow_up text, p_intimacy text, p_estimated_minutes integer, p_sort_order integer, p_active boolean)
returns uuid language sql security invoker set search_path = ''
as $$ select private.joyheart_save_opening_prompt(p_id, p_category, p_mode, p_title, p_question, p_explanation, p_follow_up, p_intimacy, p_estimated_minutes, p_sort_order, p_active); $$;

revoke all on function public.joyheart_begin_opening(uuid, text) from public, anon;
revoke all on function public.joyheart_choose_opening_prompt(uuid, uuid) from public, anon;
revoke all on function public.joyheart_save_opening_answer(uuid, text, boolean) from public, anon;
revoke all on function public.joyheart_reveal_opening(uuid) from public, anon;
revoke all on function public.joyheart_skip_opening(uuid) from public, anon;
revoke all on function public.joyheart_exit_opening(uuid) from public, anon;
revoke all on function public.joyheart_opening_state(uuid) from public, anon;
revoke all on function public.joyheart_save_opening_prompt(uuid, text, text, text, text, text, text, text, integer, integer, boolean) from public, anon;
grant execute on function public.joyheart_begin_opening(uuid, text) to authenticated;
grant execute on function public.joyheart_choose_opening_prompt(uuid, uuid) to authenticated;
grant execute on function public.joyheart_save_opening_answer(uuid, text, boolean) to authenticated;
grant execute on function public.joyheart_reveal_opening(uuid) to authenticated;
grant execute on function public.joyheart_skip_opening(uuid) to authenticated;
grant execute on function public.joyheart_exit_opening(uuid) to authenticated;
grant execute on function public.joyheart_opening_state(uuid) to authenticated;
grant execute on function public.joyheart_save_opening_prompt(uuid, text, text, text, text, text, text, text, integer, integer, boolean) to authenticated;

insert into public.opening_prompts (category, mode, title, question, explanation, follow_up, intimacy_level, estimated_minutes, is_active, sort_order)
values
  ('personality', 'quick_spark', 'A better ordinary day', 'Which small habit makes an ordinary day feel more like yours?', 'Think of something ordinary, not a secret.', 'Would you enjoy sharing that habit with someone?', 'light', 2, true, 10),
  ('lifestyle', 'quick_spark', 'Your easier hour', 'Are you more yourself in the morning or later in the evening?', 'Either answer is welcome.', null, 'light', 2, true, 20),
  ('interests', 'quick_spark', 'Something you would show', 'Which hobby or interest would you enjoy showing someone, rather than only describing it?', null, 'What first drew you to it?', 'light', 3, true, 30),
  ('communication', 'quick_spark', 'Hearing from someone', 'How do you like a person to stay in touch when life is busy?', 'There is no required pace.', null, 'light', 2, true, 40),
  ('romance', 'quick_spark', 'A thoughtful gesture', 'Which small gesture makes you feel considered?', 'Keep this light. You do not need to share a private story.', null, 'light', 2, true, 50),
  ('values', 'quick_spark', 'A quality you admire', 'Which quality do you admire quickly in someone new?', null, 'How does that quality show up in ordinary life?', 'light', 2, true, 60),
  ('compatibility', 'quick_spark', 'A good weekend', 'What does an easy weekend look like for you?', null, null, 'light', 2, true, 70),
  ('growth', 'quick_spark', 'Getting better at', 'What is something small you are gently getting better at?', null, null, 'light', 2, true, 80),
  ('values', 'deep_dive', 'A fair disagreement', 'What does a fair disagreement feel like to you?', 'You can stay general. You do not need to retell a painful argument.', 'What helps you feel respected while you disagree?', 'steady', 6, true, 110),
  ('family', 'deep_dive', 'Family, at your pace', 'How would you like family to fit into a relationship, at a pace that feels comfortable?', 'Share only what you want. Names and addresses are not needed.', null, 'steady', 6, true, 120),
  ('future', 'deep_dive', 'The next few years', 'What is one hope you hold for the next few years?', 'This can be about work, home, friendship, or rest.', null, 'steady', 6, true, 130),
  ('communication', 'deep_dive', 'After a misunderstanding', 'How do you like to repair things after a misunderstanding?', null, 'What do you need from the other person while you repair it?', 'deeper', 8, true, 140),
  ('lifestyle', 'deep_dive', 'A peaceful home', 'What helps a home feel peaceful to you?', null, null, 'steady', 6, true, 150),
  ('growth', 'deep_dive', 'A lesson about people', 'Which lesson changed how you treat people?', 'A general lesson is enough.', null, 'deeper', 8, true, 160),
  ('romance', 'deep_dive', 'Emotional safety', 'What helps you feel emotionally safe with someone?', 'You choose the depth.', null, 'deeper', 8, true, 170),
  ('compatibility', 'deep_dive', 'Togetherness and quiet', 'How do you like to balance time together with time alone?', null, null, 'steady', 6, true, 180);

insert into public.opening_prompts (category, mode, title, question, explanation, intimacy_level, estimated_minutes, is_active, sort_order)
values ('personality', 'quick_spark', 'Inactive example', 'This inactive prompt must stay hidden from members until a super admin activates it.', 'Used to prove inactive prompts are not public.', 'light', 2, false, 900);
