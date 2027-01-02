-- JoyHeart voice-notes-only production migration candidate.
-- This migration deliberately excludes call permissions and call_sessions.
-- Apply only after the live prerequisite checks and explicit release approval.
begin;

do $$
begin
  if to_regprocedure('private.joyheart_member_in_active_conversation(uuid)') is null then
    raise exception 'Missing prerequisite: private.joyheart_member_in_active_conversation(uuid)';
  end if;
  if to_regprocedure('private.joyheart_active_conversation_pair(uuid,uuid)') is null then
    raise exception 'Missing prerequisite: private.joyheart_active_conversation_pair(uuid,uuid)';
  end if;
  if to_regclass('public.conversations') is null then
    raise exception 'Missing prerequisite: public.conversations';
  end if;
  if to_regclass('public.profile_matches') is null then
    raise exception 'Missing prerequisite: public.profile_matches';
  end if;
  if to_regclass('storage.buckets') is null or to_regclass('storage.objects') is null then
    raise exception 'Missing prerequisite: Supabase Storage schema';
  end if;
end $$;

create table if not exists public.conversation_voice_notes (
  id uuid primary key default gen_random_uuid(),
  conversation_id uuid not null references public.conversations(id) on delete cascade,
  sender_id uuid not null references auth.users(id) on delete cascade,
  object_path text not null unique,
  mime_type text not null check (mime_type in ('audio/webm','audio/mp4','audio/ogg','audio/aac')),
  byte_size bigint not null check (byte_size between 1 and 10485760),
  duration_ms integer not null check (duration_ms between 1 and 120000),
  created_at timestamptz not null default now(),
  deleted_at timestamptz,
  upload_complete boolean not null default false
);
create index if not exists conversation_voice_notes_conversation_created
  on public.conversation_voice_notes(conversation_id, created_at desc);

-- Reconcile a pre-existing table only when its MIME constraint has the
-- expected generated name. Unknown constraints are intentionally not dropped.
do $$
declare c record;
begin
  -- Replace only the known MIME constraint. Never drop unrelated or
  -- custom CHECK constraints merely because their expression mentions mime_type.
  if exists (
    select 1 from pg_constraint
    where conrelid = 'public.conversation_voice_notes'::regclass
      and conname = 'conversation_voice_notes_mime_type_check'
      and contype = 'c'
  ) then
    alter table public.conversation_voice_notes
      drop constraint conversation_voice_notes_mime_type_check;
  end if;
  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.conversation_voice_notes'::regclass
      and conname = 'conversation_voice_notes_mime_type_check'
      and contype = 'c'
  ) then
    alter table public.conversation_voice_notes
      add constraint conversation_voice_notes_mime_type_check
      check (mime_type in ('audio/webm','audio/mp4','audio/ogg','audio/aac'));
  end if;
end $$;

insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
values ('joyheart-private-voice-notes','joyheart-private-voice-notes',false,10485760,
        array['audio/webm','audio/mp4','audio/ogg','audio/aac'])
on conflict (id) do update
set public=false,file_size_limit=10485760,allowed_mime_types=excluded.allowed_mime_types;

alter table public.conversation_voice_notes enable row level security;
alter table public.conversation_voice_notes force row level security;
revoke all on table public.conversation_voice_notes from public,anon,authenticated;
grant select on table public.conversation_voice_notes to authenticated;

create or replace function private.joyheart_voice_note_can_access_conversation(p_conversation_id uuid)
returns boolean language plpgsql stable security definer set search_path=''
as $$
declare v_actor uuid := (select auth.uid());
begin
  if v_actor is null or not private.joyheart_member_in_active_conversation(p_conversation_id) then
    return false;
  end if;
  return exists (
    select 1 from private.joyheart_active_conversation_pair(p_conversation_id,v_actor)
  );
end;
$$;
alter function private.joyheart_voice_note_can_access_conversation(uuid) owner to postgres;
revoke all on function private.joyheart_voice_note_can_access_conversation(uuid) from public,anon;
grant execute on function private.joyheart_voice_note_can_access_conversation(uuid) to authenticated;

create or replace function private.joyheart_voice_note_lock_conversation(
  p_conversation_id uuid,p_actor_id uuid
) returns table(match_id uuid,member_low uuid,member_high uuid)
language plpgsql volatile security definer set search_path=''
as $$
declare v_pair record;
begin
  if p_actor_id is null then
    raise exception 'Conversation unavailable' using errcode='42501';
  end if;
  select * into v_pair
  from private.joyheart_active_conversation_pair(p_conversation_id,p_actor_id);
  if not found or v_pair.match_id is null then
    raise exception 'Conversation unavailable' using errcode='42501';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(v_pair.member_low::text||':'||v_pair.member_high::text,481516)
  );
  return query
  select p.match_id,p.member_low,p.member_high
  from private.joyheart_active_conversation_pair(p_conversation_id,p_actor_id) p;
  if not found then raise exception 'Conversation unavailable' using errcode='42501'; end if;
end;
$$;
alter function private.joyheart_voice_note_lock_conversation(uuid,uuid) owner to postgres;
revoke all on function private.joyheart_voice_note_lock_conversation(uuid,uuid) from public,anon,authenticated;
grant execute on function private.joyheart_voice_note_lock_conversation(uuid,uuid) to service_role;

drop policy if exists conversation_voice_notes_participant_read on public.conversation_voice_notes;
create policy conversation_voice_notes_participant_read on public.conversation_voice_notes
for select to authenticated using (
  deleted_at is null and upload_complete is true
  and private.joyheart_voice_note_can_access_conversation(conversation_id)
);

create or replace function private.joyheart_voice_note_write_guard()
returns trigger language plpgsql security definer set search_path=''
as $$
begin
  if current_setting('joyheart.voice_note_rpc_write',true) is distinct from 'on' then
    raise exception 'Use the approved voice-note action' using errcode='42501';
  end if;
  if tg_op='DELETE' then return old; end if;
  return new;
end;
$$;
alter function private.joyheart_voice_note_write_guard() owner to postgres;
revoke all on function private.joyheart_voice_note_write_guard() from public,anon,authenticated,service_role;
-- Remove the equivalent trigger name from the superseded V2 review draft so
-- the two transaction-local write capabilities cannot conflict.
drop trigger if exists voice_notes_v2_write_guard on public.conversation_voice_notes;
drop trigger if exists voice_notes_write_guard on public.conversation_voice_notes;
create trigger voice_notes_write_guard
before insert or update or delete on public.conversation_voice_notes
for each row execute function private.joyheart_voice_note_write_guard();

create or replace function private.joyheart_server_prepare_voice_note_upload(
  p_conversation_id uuid,p_actor_id uuid,p_mime_type text,p_byte_size bigint,p_duration_ms integer
) returns table(id uuid,object_path text)
language plpgsql volatile security definer set search_path=''
as $$
declare v_id uuid:=gen_random_uuid(); v_path text;
begin
  perform private.joyheart_voice_note_lock_conversation(p_conversation_id,p_actor_id);
  if p_mime_type not in ('audio/webm','audio/mp4','audio/ogg','audio/aac')
     or p_byte_size not between 1 and 10485760
     or p_duration_ms not between 1 and 120000 then
    raise exception 'Invalid voice note' using errcode='22023';
  end if;
  v_path:=p_conversation_id::text||'/'||v_id::text;
  perform set_config('joyheart.voice_note_rpc_write','on',true);
  insert into public.conversation_voice_notes(id,conversation_id,sender_id,object_path,mime_type,byte_size,duration_ms)
  values(v_id,p_conversation_id,p_actor_id,v_path,p_mime_type,p_byte_size,p_duration_ms);
  return query select v_id,v_path;
end;
$$;
alter function private.joyheart_server_prepare_voice_note_upload(uuid,uuid,text,bigint,integer) owner to postgres;

create or replace function private.joyheart_server_complete_voice_note_upload(p_voice_note_id uuid,p_actor_id uuid)
returns void language plpgsql volatile security definer set search_path=''
as $$
declare v_note public.conversation_voice_notes%rowtype;
begin
  select * into v_note from public.conversation_voice_notes
  where id=p_voice_note_id and sender_id=p_actor_id and deleted_at is null and upload_complete=false;
  if not found then raise exception 'Voice note unavailable' using errcode='42501'; end if;
  perform private.joyheart_voice_note_lock_conversation(v_note.conversation_id,p_actor_id);
  perform 1 from public.conversation_voice_notes where id=p_voice_note_id for update;
  if not exists(select 1 from storage.objects where bucket_id='joyheart-private-voice-notes' and name=v_note.object_path) then
    raise exception 'Voice note object is not stored' using errcode='23514';
  end if;
  perform set_config('joyheart.voice_note_rpc_write','on',true);
  update public.conversation_voice_notes set upload_complete=true
  where id=p_voice_note_id and sender_id=p_actor_id and deleted_at is null and upload_complete=false;
  if not found then raise exception 'Voice note unavailable' using errcode='42501'; end if;
end;
$$;
alter function private.joyheart_server_complete_voice_note_upload(uuid,uuid) owner to postgres;

create or replace function private.joyheart_server_abandon_voice_note_upload(p_voice_note_id uuid,p_actor_id uuid)
returns void language plpgsql volatile security definer set search_path=''
as $$
begin
  perform 1 from public.conversation_voice_notes
  where id=p_voice_note_id and sender_id=p_actor_id and upload_complete=false and deleted_at is null
  for update;
  if not found then return; end if;
  perform set_config('joyheart.voice_note_rpc_write','on',true);
  update public.conversation_voice_notes set deleted_at=now()
  where id=p_voice_note_id and sender_id=p_actor_id and upload_complete=false and deleted_at is null;
end;
$$;
alter function private.joyheart_server_abandon_voice_note_upload(uuid,uuid) owner to postgres;

create or replace function private.joyheart_authorize_voice_note(p_voice_note_id uuid)
returns table(object_path text,mime_type text)
language plpgsql stable security definer set search_path=''
as $$
declare v_note public.conversation_voice_notes%rowtype;
begin
  select * into v_note from public.conversation_voice_notes
  where id=p_voice_note_id and deleted_at is null and upload_complete=true;
  if v_note.id is null or not private.joyheart_voice_note_can_access_conversation(v_note.conversation_id) then
    raise exception 'Voice note unavailable' using errcode='42501';
  end if;
  return query select v_note.object_path,v_note.mime_type;
end;
$$;
alter function private.joyheart_authorize_voice_note(uuid) owner to postgres;

create or replace function private.joyheart_authorize_voice_note_delete(p_voice_note_id uuid)
returns table(object_path text)
language plpgsql stable security definer set search_path=''
as $$
declare v_note public.conversation_voice_notes%rowtype;
begin
  select * into v_note from public.conversation_voice_notes
  where id=p_voice_note_id and sender_id=(select auth.uid()) and deleted_at is null;
  if not found then raise exception 'Voice note unavailable' using errcode='42501'; end if;
  return query select v_note.object_path;
end;
$$;
alter function private.joyheart_authorize_voice_note_delete(uuid) owner to postgres;

create or replace function private.joyheart_delete_voice_note(p_voice_note_id uuid)
returns void language plpgsql security definer set search_path=''
as $$
begin
  perform 1 from public.conversation_voice_notes
  where id=p_voice_note_id and sender_id=(select auth.uid()) and deleted_at is null for update;
  if not found then raise exception 'Voice note unavailable' using errcode='42501'; end if;
  perform set_config('joyheart.voice_note_rpc_write','on',true);
  update public.conversation_voice_notes set deleted_at=now()
  where id=p_voice_note_id and sender_id=(select auth.uid()) and deleted_at is null;
end;
$$;
alter function private.joyheart_delete_voice_note(uuid) owner to postgres;

create or replace function public.joyheart_authorize_voice_note(uuid)
returns table(object_path text,mime_type text) language sql security invoker set search_path=''
as $$ select * from private.joyheart_authorize_voice_note($1); $$;
create or replace function public.joyheart_authorize_voice_note_delete(uuid)
returns table(object_path text) language sql security invoker set search_path=''
as $$ select * from private.joyheart_authorize_voice_note_delete($1); $$;
create or replace function public.joyheart_delete_voice_note(uuid)
returns void language sql security invoker set search_path=''
as $$ select private.joyheart_delete_voice_note($1); $$;

revoke all on function private.joyheart_server_prepare_voice_note_upload(uuid,uuid,text,bigint,integer),
 private.joyheart_server_complete_voice_note_upload(uuid,uuid),
 private.joyheart_server_abandon_voice_note_upload(uuid,uuid) from public,anon,authenticated;
grant execute on function private.joyheart_server_prepare_voice_note_upload(uuid,uuid,text,bigint,integer),
 private.joyheart_server_complete_voice_note_upload(uuid,uuid),
 private.joyheart_server_abandon_voice_note_upload(uuid,uuid) to service_role;
create or replace function public.joyheart_server_prepare_voice_note_upload(uuid,uuid,text,bigint,integer)
returns table(id uuid,object_path text) language sql security invoker set search_path=''
as $$ select * from private.joyheart_server_prepare_voice_note_upload($1,$2,$3,$4,$5); $$;
create or replace function public.joyheart_server_complete_voice_note_upload(uuid,uuid)
returns void language sql security invoker set search_path=''
as $$ select private.joyheart_server_complete_voice_note_upload($1,$2); $$;
create or replace function public.joyheart_server_abandon_voice_note_upload(uuid,uuid)
returns void language sql security invoker set search_path=''
as $$ select private.joyheart_server_abandon_voice_note_upload($1,$2); $$;
revoke all on function public.joyheart_server_prepare_voice_note_upload(uuid,uuid,text,bigint,integer),
 public.joyheart_server_complete_voice_note_upload(uuid,uuid),
 public.joyheart_server_abandon_voice_note_upload(uuid,uuid) from public,anon,authenticated;
grant execute on function public.joyheart_server_prepare_voice_note_upload(uuid,uuid,text,bigint,integer),
 public.joyheart_server_complete_voice_note_upload(uuid,uuid),
 public.joyheart_server_abandon_voice_note_upload(uuid,uuid) to service_role;

revoke all on function private.joyheart_authorize_voice_note(uuid),
 private.joyheart_authorize_voice_note_delete(uuid),private.joyheart_delete_voice_note(uuid) from public,anon;
grant execute on function private.joyheart_authorize_voice_note(uuid),
 private.joyheart_authorize_voice_note_delete(uuid),private.joyheart_delete_voice_note(uuid) to authenticated;
revoke all on function public.joyheart_authorize_voice_note(uuid),
 public.joyheart_authorize_voice_note_delete(uuid),public.joyheart_delete_voice_note(uuid) from public,anon;
grant execute on function public.joyheart_authorize_voice_note(uuid),
 public.joyheart_authorize_voice_note_delete(uuid),public.joyheart_delete_voice_note(uuid) to authenticated;

commit;

-- Rollback is intentionally forward-only after user recordings exist:
-- disable UI/routes first, then use a separately reviewed cleanup migration.
-- Do not drop the table or bucket automatically; that would destroy user content.
