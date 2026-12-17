-- An edit must enforce the same block rule as sending, inside the
-- security-definer function. Client RLS is not the authorization check.
-- The public wrapper is security definer so authenticated clients cannot
-- call the private implementation directly.

create or replace function private.joyheart_block_member(p_target_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := auth.uid();
  v_low uuid;
  v_high uuid;
begin
  if v_actor is null then raise exception 'Authentication required'; end if;
  if p_target_id is null or p_target_id = v_actor then raise exception 'Invalid target'; end if;

  v_low := least(v_actor, p_target_id);
  v_high := greatest(v_actor, p_target_id);
  -- Same pair lock as message editing, taken before the block row exists.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(v_low::text || ':' || v_high::text, 481516));

  insert into public.profile_blocks(blocker_id, blocked_id)
  values (v_actor, p_target_id)
  on conflict (blocker_id, blocked_id) do nothing;

  update public.profile_matches
  set status = 'blocked', ended_at = now()
  where member_low = v_low and member_high = v_high and status = 'active';
end;
$$;

alter function private.joyheart_block_member(uuid) owner to postgres;

create or replace function private.joyheart_edit_message(p_message_id uuid, p_body text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := auth.uid();
  v_conversation uuid;
  v_previous text;
  v_low uuid;
  v_high uuid;
  v_status text;
  v_updated integer;
begin
  if v_actor is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;
  if p_body is null or char_length(pg_catalog.btrim(p_body)) not between 1 and 4000 then
    raise exception 'Message must be between 1 and 4000 characters' using errcode = '22023';
  end if;

  select message.conversation_id, message.body
    into v_conversation, v_previous
  from public.messages message
  where message.id = p_message_id
    and message.sender_id = v_actor
    and message.deleted_at is null
    and message.created_at > pg_catalog.now() - interval '15 minutes'
  for update;

  if v_conversation is null then
    raise exception 'This message can no longer be edited' using errcode = '42501';
  end if;

  select m.member_low, m.member_high
    into v_low, v_high
  from public.conversations c
  join public.profile_matches m on m.id = c.match_id
  where c.id = v_conversation;

  if v_low is null or v_actor not in (v_low, v_high) then
    raise exception 'Conversation is unavailable' using errcode = '42501';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(v_low::text || ':' || v_high::text, 481516));

  select m.status
    into v_status
  from public.conversations c
  join public.profile_matches m on m.id = c.match_id
  where c.id = v_conversation
  for update of m;

  if v_status is distinct from 'active' or v_actor not in (v_low, v_high) then
    raise exception 'Conversation is unavailable' using errcode = '42501';
  end if;

  if exists (
    select 1
    from public.profile_blocks blocked
    where (blocked.blocker_id = v_low and blocked.blocked_id = v_high)
       or (blocked.blocker_id = v_high and blocked.blocked_id = v_low)
  ) then
    raise exception 'Conversation is unavailable' using errcode = '42501';
  end if;

  insert into private.joyheart_message_revisions (message_id, conversation_id, editor_id, previous_body)
  values (p_message_id, v_conversation, v_actor, v_previous);

  update public.messages
  set body = pg_catalog.btrim(p_body),
      edited_at = pg_catalog.now()
  where id = p_message_id
    and sender_id = v_actor
    and deleted_at is null;
  get diagnostics v_updated = row_count;
  if v_updated <> 1 then
    raise exception 'This message can no longer be edited' using errcode = '42501';
  end if;
end;
$$;

alter function private.joyheart_edit_message(uuid, text) owner to postgres;
revoke all on function private.joyheart_edit_message(uuid, text) from public, anon, authenticated;

create or replace function public.joyheart_edit_message(p_message_id uuid, p_body text)
returns void
language sql
security definer
set search_path = ''
as $$
  select private.joyheart_edit_message(p_message_id, p_body);
$$;

alter function public.joyheart_edit_message(uuid, text) owner to postgres;
revoke all on function public.joyheart_edit_message(uuid, text) from public, anon;
grant execute on function public.joyheart_edit_message(uuid, text) to authenticated;

-- A deleted message must not return its stored body to report reviewers.
-- Deleted-message evidence stays on the Super Admin function.
create or replace function private.joyheart_open_member_report(p_report_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := auth.uid();
  v_report public.member_reports%rowtype;
begin
  perform private.joyheart_require_report_staff();
  if p_report_id is null then
    raise exception 'JOYHEART_REPORT_NOT_FOUND' using errcode = 'P0002';
  end if;

  select * into v_report from public.member_reports where id = p_report_id;
  if not found then
    raise exception 'JOYHEART_REPORT_NOT_FOUND' using errcode = 'P0002';
  end if;

  insert into private.joyheart_report_review_audit (report_id, actor_id, action)
  values (v_report.id, v_actor, 'open_report');

  return jsonb_build_object(
    'report', jsonb_build_object(
      'id', v_report.id,
      'reporter_id', v_report.reporter_id,
      'reported_id', v_report.reported_id,
      'conversation_id', v_report.conversation_id,
      'message_id', v_report.message_id,
      'reason', v_report.reason,
      'status', v_report.status,
      'created_at', v_report.created_at
    ),
    'messages', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', message.id,
        'sender_id', message.sender_id,
        'body', case when message.deleted_at is null then message.body else '[This message was deleted]' end,
        'created_at', message.created_at,
        'edited_at', message.edited_at,
        'deleted_at', message.deleted_at,
        'read_at', message.read_at,
        'reply_to_message_id', message.reply_to_message_id
      ) order by message.created_at, message.id)
      from public.messages message
      where v_report.conversation_id is not null
        and message.conversation_id = v_report.conversation_id
    ), '[]'::jsonb)
  );
end;
$$;

alter function private.joyheart_open_member_report(uuid) owner to postgres;
revoke all on function private.joyheart_open_member_report(uuid) from public, anon, authenticated;
