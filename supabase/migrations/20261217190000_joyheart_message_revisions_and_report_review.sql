-- Preserve the previous text of an edited message, and let active staff
-- review member reports without giving members access to that evidence.
-- This does not enable FORCE RLS and does not change send, block, or unmatch.

create table if not exists private.joyheart_message_revisions (
  id uuid primary key default gen_random_uuid(),
  message_id uuid not null,
  conversation_id uuid not null,
  editor_id uuid not null,
  previous_body text not null,
  revised_at timestamptz not null default pg_catalog.now()
);

alter table private.joyheart_message_revisions enable row level security;
revoke all on table private.joyheart_message_revisions from public, anon, authenticated;

create index if not exists joyheart_message_revisions_message_idx
  on private.joyheart_message_revisions (message_id, revised_at);

create or replace function private.joyheart_message_revisions_immutable()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  raise exception 'JOYHEART_MESSAGE_REVISION_IMMUTABLE' using errcode = '42501';
end;
$$;

alter function private.joyheart_message_revisions_immutable() owner to postgres;
revoke all on function private.joyheart_message_revisions_immutable() from public, anon, authenticated;

drop trigger if exists joyheart_message_revisions_immutable on private.joyheart_message_revisions;
create trigger joyheart_message_revisions_immutable
  before update or delete on private.joyheart_message_revisions
  for each row execute function private.joyheart_message_revisions_immutable();

drop trigger if exists joyheart_message_revisions_immutable_truncate on private.joyheart_message_revisions;
create trigger joyheart_message_revisions_immutable_truncate
  before truncate on private.joyheart_message_revisions
  for each statement execute function private.joyheart_message_revisions_immutable();

create table if not exists private.joyheart_report_review_audit (
  id uuid primary key default gen_random_uuid(),
  report_id uuid not null,
  actor_id uuid not null,
  action text not null check (action in ('open_report', 'view_revisions', 'view_deleted_evidence')),
  created_at timestamptz not null default pg_catalog.now()
);

alter table private.joyheart_report_review_audit enable row level security;
revoke all on table private.joyheart_report_review_audit from public, anon, authenticated;

create index if not exists joyheart_report_review_audit_report_idx
  on private.joyheart_report_review_audit (report_id, created_at desc);

create or replace function private.joyheart_report_review_audit_immutable()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  raise exception 'JOYHEART_REPORT_AUDIT_IMMUTABLE' using errcode = '42501';
end;
$$;

alter function private.joyheart_report_review_audit_immutable() owner to postgres;
revoke all on function private.joyheart_report_review_audit_immutable() from public, anon, authenticated;

drop trigger if exists joyheart_report_review_audit_immutable on private.joyheart_report_review_audit;
create trigger joyheart_report_review_audit_immutable
  before update or delete on private.joyheart_report_review_audit
  for each row execute function private.joyheart_report_review_audit_immutable();

drop trigger if exists joyheart_report_review_audit_immutable_truncate on private.joyheart_report_review_audit;
create trigger joyheart_report_review_audit_immutable_truncate
  before truncate on private.joyheart_report_review_audit
  for each statement execute function private.joyheart_report_review_audit_immutable();

create index if not exists member_reports_created_id_idx
  on public.member_reports (created_at desc, id desc);

-- The previous body is stored in the same transaction as the edit.
-- Only the original sender can edit, and only during the existing 15-minute window.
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
begin
  if v_actor is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;
  if p_body is null or char_length(pg_catalog.btrim(p_body)) not between 1 and 4000 then
    raise exception 'Message must be between 1 and 4000 characters' using errcode = '22023';
  end if;

  select conversation_id, body
    into v_conversation, v_previous
  from public.messages
  where id = p_message_id
    and sender_id = v_actor
    and deleted_at is null
    and created_at > pg_catalog.now() - interval '15 minutes'
  for update;

  if v_conversation is null then
    raise exception 'This message can no longer be edited' using errcode = '42501';
  end if;

  if not exists (
    select 1
    from public.conversations c
    join public.profile_matches m on m.id = c.match_id
    where c.id = v_conversation
      and m.status = 'active'
      and v_actor in (m.member_low, m.member_high)
  ) then
    raise exception 'Conversation is unavailable' using errcode = '42501';
  end if;

  insert into private.joyheart_message_revisions (message_id, conversation_id, editor_id, previous_body)
  values (p_message_id, v_conversation, v_actor, v_previous);

  update public.messages
  set body = pg_catalog.btrim(p_body),
      edited_at = pg_catalog.now()
  where id = p_message_id;
end;
$$;

alter function private.joyheart_edit_message(uuid, text) owner to postgres;
revoke all on function private.joyheart_edit_message(uuid, text) from public, anon;
grant execute on function private.joyheart_edit_message(uuid, text) to authenticated;

create or replace function private.joyheart_require_report_staff()
returns text
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_role text := private.joyheart_current_staff_role();
begin
  if auth.uid() is null or v_role is null or not private.joyheart_is_active_staff() then
    raise exception 'JOYHEART_STAFF_REQUIRED' using errcode = '42501';
  end if;
  if v_role not in ('moderator', 'admin', 'super_admin') then
    raise exception 'JOYHEART_STAFF_REQUIRED' using errcode = '42501';
  end if;
  return v_role;
end;
$$;

alter function private.joyheart_require_report_staff() owner to postgres;
revoke all on function private.joyheart_require_report_staff() from public, anon, authenticated;

create or replace function private.joyheart_list_member_reports(
  p_before_created_at timestamptz default null,
  p_before_id uuid default null,
  p_limit integer default 50
)
returns table (
  id uuid,
  reporter_id uuid,
  reported_id uuid,
  conversation_id uuid,
  message_id uuid,
  reason text,
  status text,
  created_at timestamptz
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_limit integer;
begin
  perform private.joyheart_require_report_staff();
  if (p_before_created_at is null) <> (p_before_id is null) then
    raise exception 'JOYHEART_INVALID_REPORT_CURSOR' using errcode = '22023';
  end if;
  v_limit := least(greatest(coalesce(p_limit, 50), 1), 50);

  return query
  select report.id,
         report.reporter_id,
         report.reported_id,
         report.conversation_id,
         report.message_id,
         report.reason,
         report.status,
         report.created_at
  from public.member_reports report
  where p_before_created_at is null
     or (report.created_at, report.id) < (p_before_created_at, p_before_id)
  order by report.created_at desc, report.id desc
  limit v_limit;
end;
$$;

alter function private.joyheart_list_member_reports(timestamptz, uuid, integer) owner to postgres;
revoke all on function private.joyheart_list_member_reports(timestamptz, uuid, integer) from public, anon, authenticated;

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
        'body', message.body,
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

create or replace function private.joyheart_report_message_revisions(p_report_id uuid)
returns table (
  message_id uuid,
  editor_id uuid,
  previous_body text,
  revised_at timestamptz
)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := auth.uid();
  v_role text;
  v_conversation uuid;
begin
  v_role := private.joyheart_require_report_staff();
  if v_role not in ('admin', 'super_admin') then
    raise exception 'JOYHEART_STAFF_EVIDENCE_FORBIDDEN' using errcode = '42501';
  end if;

  select report.conversation_id into v_conversation
  from public.member_reports report
  where report.id = p_report_id;
  if v_conversation is null and not exists (select 1 from public.member_reports report where report.id = p_report_id) then
    raise exception 'JOYHEART_REPORT_NOT_FOUND' using errcode = 'P0002';
  end if;

  insert into private.joyheart_report_review_audit (report_id, actor_id, action)
  values (p_report_id, v_actor, 'view_revisions');

  return query
  select revision.message_id, revision.editor_id, revision.previous_body, revision.revised_at
  from private.joyheart_message_revisions revision
  where v_conversation is not null
    and revision.conversation_id = v_conversation
  order by revision.revised_at, revision.id;
end;
$$;

alter function private.joyheart_report_message_revisions(uuid) owner to postgres;
revoke all on function private.joyheart_report_message_revisions(uuid) from public, anon, authenticated;

create or replace function private.joyheart_report_deleted_evidence(p_report_id uuid)
returns table (
  message_id uuid,
  sender_id uuid,
  original_body text,
  original_created_at timestamptz,
  deleted_at timestamptz
)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := auth.uid();
  v_role text;
  v_conversation uuid;
begin
  v_role := private.joyheart_require_report_staff();
  if v_role is distinct from 'super_admin' then
    raise exception 'JOYHEART_DELETED_EVIDENCE_FORBIDDEN' using errcode = '42501';
  end if;

  select report.conversation_id into v_conversation
  from public.member_reports report
  where report.id = p_report_id;
  if not found then
    raise exception 'JOYHEART_REPORT_NOT_FOUND' using errcode = 'P0002';
  end if;

  insert into private.joyheart_report_review_audit (report_id, actor_id, action)
  values (p_report_id, v_actor, 'view_deleted_evidence');

  return query
  select evidence.message_id,
         evidence.sender_id,
         evidence.original_body,
         evidence.original_created_at,
         evidence.deleted_at
  from private.joyheart_message_evidence evidence
  where v_conversation is not null
    and evidence.conversation_id = v_conversation
  order by evidence.deleted_at, evidence.message_id;
end;
$$;

alter function private.joyheart_report_deleted_evidence(uuid) owner to postgres;
revoke all on function private.joyheart_report_deleted_evidence(uuid) from public, anon, authenticated;

create or replace function public.joyheart_list_member_reports(
  p_before_created_at timestamptz default null,
  p_before_id uuid default null,
  p_limit integer default 50
)
returns table (
  id uuid,
  reporter_id uuid,
  reported_id uuid,
  conversation_id uuid,
  message_id uuid,
  reason text,
  status text,
  created_at timestamptz
)
language sql
security definer
set search_path = ''
as $$
  select * from private.joyheart_list_member_reports(p_before_created_at, p_before_id, p_limit);
$$;

alter function public.joyheart_list_member_reports(timestamptz, uuid, integer) owner to postgres;
revoke all on function public.joyheart_list_member_reports(timestamptz, uuid, integer) from public, anon;
grant execute on function public.joyheart_list_member_reports(timestamptz, uuid, integer) to authenticated;

create or replace function public.joyheart_open_member_report(p_report_id uuid)
returns jsonb
language sql
security definer
set search_path = ''
as $$
  select private.joyheart_open_member_report(p_report_id);
$$;

alter function public.joyheart_open_member_report(uuid) owner to postgres;
revoke all on function public.joyheart_open_member_report(uuid) from public, anon;
grant execute on function public.joyheart_open_member_report(uuid) to authenticated;

create or replace function public.joyheart_report_message_revisions(p_report_id uuid)
returns table (
  message_id uuid,
  editor_id uuid,
  previous_body text,
  revised_at timestamptz
)
language sql
security definer
set search_path = ''
as $$
  select * from private.joyheart_report_message_revisions(p_report_id);
$$;

alter function public.joyheart_report_message_revisions(uuid) owner to postgres;
revoke all on function public.joyheart_report_message_revisions(uuid) from public, anon;
grant execute on function public.joyheart_report_message_revisions(uuid) to authenticated;

create or replace function public.joyheart_report_deleted_evidence(p_report_id uuid)
returns table (
  message_id uuid,
  sender_id uuid,
  original_body text,
  original_created_at timestamptz,
  deleted_at timestamptz
)
language sql
security definer
set search_path = ''
as $$
  select * from private.joyheart_report_deleted_evidence(p_report_id);
$$;

alter function public.joyheart_report_deleted_evidence(uuid) owner to postgres;
revoke all on function public.joyheart_report_deleted_evidence(uuid) from public, anon;
grant execute on function public.joyheart_report_deleted_evidence(uuid) to authenticated;

do $$
begin
  if exists (select 1 from pg_catalog.pg_roles where rolname = 'service_role') then
    revoke all on table private.joyheart_message_revisions from service_role;
    revoke all on table private.joyheart_report_review_audit from service_role;
  end if;
end;
$$;
