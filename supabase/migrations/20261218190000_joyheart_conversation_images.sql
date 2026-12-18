-- Phase B conversation images. Do not apply to production until a separate
-- database and storage approval. This does not change Discovery, profile
-- photos, reactions, typing, or Guided Opening Acts.

create or replace function private.joyheart_message_body_shape_ok(p_body text)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select p_body is not null
    and pg_catalog.char_length(p_body) <= 4000
    and (
      p_body = ''
      or p_body ~ U&'[^[:space:]\0085\00A0\1680\180E\2000-\200A\2028\2029\202F\205F\3000]'
    );
$$;

alter function private.joyheart_message_body_shape_ok(text) owner to postgres;
revoke all on function private.joyheart_message_body_shape_ok(text) from public, anon, authenticated;

do $$
declare
  v_name text;
begin
  for v_name in
    select con.conname
    from pg_catalog.pg_constraint con
    where con.conrelid = 'public.messages'::pg_catalog.regclass
      and con.contype = 'c'
      and pg_catalog.pg_get_constraintdef(con.oid) ilike '%body%'
      and con.conname is distinct from 'messages_body_shape'
  loop
    execute pg_catalog.format('alter table public.messages drop constraint %I', v_name);
  end loop;
end
$$;

alter table public.messages drop constraint if exists messages_body_shape;
alter table public.messages
  add constraint messages_body_shape
  check (private.joyheart_message_body_shape_ok(body));

create table if not exists public.conversation_media (
  id uuid primary key default pg_catalog.gen_random_uuid(),
  conversation_id uuid not null references public.conversations(id) on delete cascade,
  message_id uuid references public.messages(id) on delete no action,
  owner_id uuid not null references auth.users(id) on delete cascade,
  position integer,
  status text not null check (status in ('receiving', 'pending', 'ready', 'rejected', 'abandoned', 'withdrawn')),
  idempotency_key uuid not null,
  object_nonce text not null,
  storage_bucket text not null default 'joyheart-conversation-media',
  storage_path text,
  thumb_path text,
  reserved_bytes integer not null default 5242880,
  byte_size integer,
  width integer,
  height integer,
  sha256_hex text,
  failure_code text,
  created_at timestamptz not null default pg_catalog.now(),
  validated_at timestamptz,
  ready_at timestamptz,
  withdrawn_at timestamptz,
  expires_at timestamptz,
  constraint conversation_media_nonce_check check (object_nonce ~ '^[0-9a-f]{32}$'),
  constraint conversation_media_position_check check (position is null or position between 1 and 4),
  constraint conversation_media_reserved_check check (reserved_bytes between 1 and 5242880),
  constraint conversation_media_size_check check (byte_size is null or byte_size between 1 and 5242880),
  constraint conversation_media_dimension_check check (
    (width is null and height is null)
    or (width between 1 and 8192 and height between 1 and 8192 and width::bigint * height::bigint <= 6000000)
  ),
  constraint conversation_media_sha_check check (sha256_hex is null or sha256_hex ~ '^[0-9a-f]{64}$'),
  constraint conversation_media_bucket_check check (storage_bucket = 'joyheart-conversation-media'),
  constraint conversation_media_failure_check check (failure_code is null or pg_catalog.char_length(failure_code) between 1 and 40)
);

create unique index if not exists conversation_media_idempotency_key
  on public.conversation_media (owner_id, conversation_id, idempotency_key)
  where status in ('receiving', 'pending');

create unique index if not exists conversation_media_message_position
  on public.conversation_media (message_id, position)
  where message_id is not null and position is not null;

create index if not exists conversation_media_conversation_status_idx
  on public.conversation_media (conversation_id, status, created_at);

create index if not exists conversation_media_message_idx
  on public.conversation_media (message_id);

alter table public.conversation_media enable row level security;
revoke all on table public.conversation_media from public, anon, authenticated;

create table if not exists private.joyheart_media_evidence (
  report_id uuid not null references public.member_reports(id) on delete cascade,
  media_id uuid not null,
  message_id uuid not null,
  conversation_id uuid not null,
  source_sha256 text not null,
  evidence_bucket text not null default 'joyheart-media-evidence',
  evidence_path text not null,
  copy_status text not null check (copy_status in ('held', 'copying', 'complete', 'failed')),
  copy_attempts integer not null default 0,
  claimed_at timestamptz,
  copied_at timestamptz,
  primary key (report_id, media_id),
  constraint joyheart_media_evidence_sha_check check (source_sha256 ~ '^[0-9a-f]{64}$'),
  constraint joyheart_media_evidence_bucket_check check (evidence_bucket = 'joyheart-media-evidence'),
  constraint joyheart_media_evidence_attempts_check check (copy_attempts between 0 and 5)
);

revoke all on table private.joyheart_media_evidence from public, anon, authenticated;

create or replace function private.joyheart_assert_captionless_has_ready_image(p_message_id uuid)
returns void
language plpgsql
set search_path = ''
as $$
begin
  if p_message_id is null then
    return;
  end if;
  if exists (
    select 1
    from public.messages message
    where message.id = p_message_id
      and message.body = ''
  ) and not exists (
    select 1
    from public.conversation_media media
    where media.message_id = p_message_id
      and media.status = 'ready'
  ) then
    raise exception 'JOYHEART_CAPTIONLESS_IMAGE_REQUIRED' using errcode = '23514';
  end if;
end;
$$;

alter function private.joyheart_assert_captionless_has_ready_image(uuid) owner to postgres;
revoke all on function private.joyheart_assert_captionless_has_ready_image(uuid) from public, anon, authenticated;

create or replace function private.joyheart_messages_body_requires_image()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.body = '' then
    perform private.joyheart_assert_captionless_has_ready_image(new.id);
  end if;
  return null;
end;
$$;

alter function private.joyheart_messages_body_requires_image() owner to postgres;
revoke all on function private.joyheart_messages_body_requires_image() from public, anon, authenticated;

drop trigger if exists messages_body_requires_image on public.messages;
create constraint trigger messages_body_requires_image
after insert or update of body on public.messages
deferrable initially deferred
for each row
execute function private.joyheart_messages_body_requires_image();

create or replace function private.joyheart_conversation_media_captionless_guard()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'DELETE' then
    perform private.joyheart_assert_captionless_has_ready_image(old.message_id);
  else
    perform private.joyheart_assert_captionless_has_ready_image(new.message_id);
    if old.message_id is distinct from new.message_id then
      perform private.joyheart_assert_captionless_has_ready_image(old.message_id);
    end if;
  end if;
  return null;
end;
$$;

alter function private.joyheart_conversation_media_captionless_guard() owner to postgres;
revoke all on function private.joyheart_conversation_media_captionless_guard() from public, anon, authenticated;

drop trigger if exists conversation_media_captionless_guard on public.conversation_media;
create constraint trigger conversation_media_captionless_guard
after update of message_id, status or delete
on public.conversation_media
deferrable initially deferred
for each row
execute function private.joyheart_conversation_media_captionless_guard();

create or replace function private.joyheart_active_conversation_pair(p_conversation_id uuid, p_actor uuid)
returns table (match_id uuid, member_low uuid, member_high uuid)
language sql
stable
set search_path = ''
as $$
  select m.id, m.member_low, m.member_high
  from public.conversations c
  join public.profile_matches m on m.id = c.match_id
  where c.id = p_conversation_id
    and m.status = 'active'
    and p_actor in (m.member_low, m.member_high)
    and not exists (
      select 1
      from public.profile_blocks blocked
      where (blocked.blocker_id = m.member_low and blocked.blocked_id = m.member_high)
         or (blocked.blocker_id = m.member_high and blocked.blocked_id = m.member_low)
    );
$$;

alter function private.joyheart_active_conversation_pair(uuid, uuid) owner to postgres;
revoke all on function private.joyheart_active_conversation_pair(uuid, uuid) from public, anon, authenticated;

create or replace function private.joyheart_lock_image_pair(p_actor uuid, p_low uuid, p_high uuid, p_match_id uuid)
returns void
language plpgsql
set search_path = ''
as $$
begin
  -- Image rate lock first. Never take key 0, and never take this key after 481516.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_actor::text, 481517));
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_low::text || ':' || p_high::text, 481516));
  perform 1 from public.profile_matches match_row where match_row.id = p_match_id for update;
end;
$$;

alter function private.joyheart_lock_image_pair(uuid, uuid, uuid, uuid) owner to postgres;
revoke all on function private.joyheart_lock_image_pair(uuid, uuid, uuid, uuid) from public, anon, authenticated;

create or replace function private.joyheart_prepare_image_upload(p_conversation_id uuid, p_idempotency_key uuid)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := auth.uid();
  v_match uuid;
  v_low uuid;
  v_high uuid;
  v_existing uuid;
  v_used bigint;
  v_id uuid;
  v_nonce text;
begin
  if v_actor is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;
  if p_conversation_id is null or p_idempotency_key is null then
    raise exception 'JOYHEART_IMAGE_INPUT' using errcode = '22023';
  end if;
  select pair.match_id, pair.member_low, pair.member_high
    into v_match, v_low, v_high
  from private.joyheart_active_conversation_pair(p_conversation_id, v_actor) pair;
  if v_match is null then
    raise exception 'Conversation is unavailable' using errcode = '42501';
  end if;
  perform private.joyheart_lock_image_pair(v_actor, v_low, v_high, v_match);
  select pair.match_id into v_match
  from private.joyheart_active_conversation_pair(p_conversation_id, v_actor) pair;
  if v_match is null then
    raise exception 'Conversation is unavailable' using errcode = '42501';
  end if;
  select media.id into v_existing
  from public.conversation_media media
  where media.owner_id = v_actor
    and media.conversation_id = p_conversation_id
    and media.idempotency_key = p_idempotency_key
    and media.status in ('receiving', 'pending')
  for update;
  if v_existing is not null then
    return v_existing;
  end if;
  if (
    select pg_catalog.count(*)
    from public.conversation_media media
    where media.owner_id = v_actor
      and media.created_at > pg_catalog.now() - interval '10 minutes'
  ) >= 30 then
    raise exception 'JOYHEART_IMAGE_RATE_LIMIT' using errcode = '23514';
  end if;
  perform 1
  from public.conversation_media media
  where media.conversation_id = p_conversation_id
    and media.status in ('receiving', 'pending', 'ready')
  for update;
  select coalesce(pg_catalog.sum(
    case
      when media.status = 'receiving' then media.reserved_bytes
      else media.byte_size
    end
  ), 0) into v_used
  from public.conversation_media media
  where media.conversation_id = p_conversation_id
    and media.status in ('receiving', 'pending', 'ready');
  if v_used + 5242880 > 104857600 then
    raise exception 'JOYHEART_IMAGE_QUOTA' using errcode = '23514';
  end if;
  v_nonce := pg_catalog.replace(pg_catalog.gen_random_uuid()::text, '-', '');
  insert into public.conversation_media (
    conversation_id, owner_id, status, idempotency_key, object_nonce,
    storage_bucket, storage_path, thumb_path, reserved_bytes, expires_at
  )
  values (
    p_conversation_id, v_actor, 'receiving', p_idempotency_key, v_nonce,
    'joyheart-conversation-media',
    p_conversation_id::text || '/' || pg_catalog.gen_random_uuid()::text,
    null,
    5242880,
    pg_catalog.now() + interval '1 hour'
  )
  returning id into v_id;
  update public.conversation_media
  set storage_path = conversation_id::text || '/' || id::text || '.' || object_nonce || '.webp',
      thumb_path = conversation_id::text || '/' || id::text || '.' || object_nonce || '.thumb.webp'
  where id = v_id;
  return v_id;
end;
$$;

alter function private.joyheart_prepare_image_upload(uuid, uuid) owner to postgres;
revoke all on function private.joyheart_prepare_image_upload(uuid, uuid) from public, anon, authenticated;

create or replace function private.joyheart_media_upload_target(p_media_id uuid, p_owner_id uuid)
returns table (storage_bucket text, storage_path text, thumb_path text)
language plpgsql
security definer
set search_path = ''
as $$
begin
  return query
  select media.storage_bucket, media.storage_path, media.thumb_path
  from public.conversation_media media
  where media.id = p_media_id
    and media.owner_id = p_owner_id
    and media.status = 'receiving'
    and media.storage_path is not null
    and media.thumb_path is not null;
end;
$$;

alter function private.joyheart_media_upload_target(uuid, uuid) owner to postgres;
revoke all on function private.joyheart_media_upload_target(uuid, uuid) from public, anon, authenticated;

-- Metadata for an already pending upload. The Worker must read the stored
-- object back before telling the member the draft can be restored. This does
-- not change status and does not allocate another object.
create or replace function private.joyheart_media_pending_resume(p_media_id uuid, p_owner_id uuid, p_conversation_id uuid)
returns table (
  media_id uuid,
  width integer,
  height integer,
  byte_size integer,
  sha256_hex text,
  storage_bucket text,
  storage_path text,
  thumb_path text
)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  return query
  select media.id, media.width, media.height, media.byte_size, media.sha256_hex,
         media.storage_bucket, media.storage_path, media.thumb_path
  from public.conversation_media media
  where media.id = p_media_id
    and media.owner_id = p_owner_id
    and media.conversation_id = p_conversation_id
    and media.status = 'pending'
    and media.message_id is null
    and media.width is not null
    and media.height is not null
    and media.byte_size is not null
    and media.sha256_hex is not null
    and media.storage_bucket = 'joyheart-conversation-media'
    and media.storage_path is not null
    and media.thumb_path is not null;
end;
$$;

alter function private.joyheart_media_pending_resume(uuid, uuid, uuid) owner to postgres;
revoke all on function private.joyheart_media_pending_resume(uuid, uuid, uuid) from public, anon, authenticated;

create or replace function private.joyheart_complete_image_upload(
  p_media_id uuid,
  p_owner_id uuid,
  p_byte_size integer,
  p_width integer,
  p_height integer,
  p_sha256_hex text
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row public.conversation_media%rowtype;
begin
  if p_sha256_hex is null or p_sha256_hex !~ '^[0-9a-f]{64}$'
     or p_byte_size is null or p_byte_size < 1 or p_byte_size > 5242880
     or p_width is null or p_height is null
     or p_width < 1 or p_height < 1 or p_width > 8192 or p_height > 8192
     or p_width::bigint * p_height::bigint > 6000000 then
    raise exception 'JOYHEART_IMAGE_INPUT' using errcode = '22023';
  end if;
  select * into v_row
  from public.conversation_media media
  where media.id = p_media_id
  for update;
  if v_row.id is null or v_row.owner_id is distinct from p_owner_id then
    raise exception 'JOYHEART_IMAGE_NOT_FOUND' using errcode = 'P0002';
  end if;
  if v_row.status = 'pending'
     and v_row.sha256_hex = p_sha256_hex
     and v_row.byte_size = p_byte_size
     and v_row.width = p_width
     and v_row.height = p_height then
    return;
  end if;
  if v_row.status = 'pending' then
    raise exception 'JOYHEART_IMAGE_HASH_MISMATCH' using errcode = '23514';
  end if;
  if v_row.status is distinct from 'receiving' or v_row.message_id is not null then
    raise exception 'JOYHEART_IMAGE_NOT_FOUND' using errcode = 'P0002';
  end if;
  update public.conversation_media
  set status = 'pending',
      byte_size = p_byte_size,
      width = p_width,
      height = p_height,
      sha256_hex = p_sha256_hex,
      reserved_bytes = p_byte_size,
      validated_at = pg_catalog.now(),
      expires_at = pg_catalog.now() + interval '24 hours',
      storage_bucket = 'joyheart-conversation-media',
      storage_path = conversation_id::text || '/' || id::text || '.' || object_nonce || '.webp',
      thumb_path = conversation_id::text || '/' || id::text || '.' || object_nonce || '.thumb.webp'
  where id = p_media_id;
end;
$$;

alter function private.joyheart_complete_image_upload(uuid, uuid, integer, integer, integer, text) owner to postgres;
revoke all on function private.joyheart_complete_image_upload(uuid, uuid, integer, integer, integer, text) from public, anon, authenticated;

create or replace function private.joyheart_fail_image_upload(p_media_id uuid, p_owner_id uuid, p_code text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if p_code is null or pg_catalog.char_length(p_code) < 1 or pg_catalog.char_length(p_code) > 40 then
    raise exception 'JOYHEART_IMAGE_INPUT' using errcode = '22023';
  end if;
  update public.conversation_media
  set status = 'rejected',
      failure_code = p_code,
      expires_at = pg_catalog.now() + interval '1 hour'
  where id = p_media_id
    and owner_id = p_owner_id
    and status = 'receiving'
    and message_id is null;
end;
$$;

alter function private.joyheart_fail_image_upload(uuid, uuid, text) owner to postgres;
revoke all on function private.joyheart_fail_image_upload(uuid, uuid, text) from public, anon, authenticated;

create or replace function private.joyheart_abandon_image_upload(p_media_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := auth.uid();
begin
  if v_actor is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;
  update public.conversation_media
  set status = 'abandoned',
      expires_at = pg_catalog.now() + interval '1 hour'
  where id = p_media_id
    and owner_id = v_actor
    and message_id is null
    and status in ('receiving', 'pending');
end;
$$;

alter function private.joyheart_abandon_image_upload(uuid) owner to postgres;
revoke all on function private.joyheart_abandon_image_upload(uuid) from public, anon, authenticated;

create or replace function private.joyheart_commit_image_message(
  p_conversation_id uuid,
  p_caption text,
  p_media_ids uuid[],
  p_reply_to_message_id uuid default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := auth.uid();
  v_match uuid;
  v_low uuid;
  v_high uuid;
  v_body text;
  v_count integer;
  v_message_id uuid;
begin
  if v_actor is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;
  if p_media_ids is null or pg_catalog.cardinality(p_media_ids) < 1 or pg_catalog.cardinality(p_media_ids) > 4 then
    raise exception 'JOYHEART_IMAGE_COUNT' using errcode = '22023';
  end if;
  if (select pg_catalog.count(distinct item) from pg_catalog.unnest(p_media_ids) item) <> pg_catalog.cardinality(p_media_ids) then
    raise exception 'JOYHEART_IMAGE_COUNT' using errcode = '22023';
  end if;
  if p_caption is not null and pg_catalog.char_length(p_caption) > 4000 then
    raise exception 'Message must be between 1 and 4000 characters' using errcode = '22023';
  end if;
  if p_caption is null or p_caption = '' then
    v_body := '';
  else
    v_body := pg_catalog.btrim(p_caption);
    if v_body = '' or not private.joyheart_message_body_shape_ok(v_body) then
      raise exception 'Message must be between 1 and 4000 characters' using errcode = '22023';
    end if;
  end if;
  select pair.match_id, pair.member_low, pair.member_high
    into v_match, v_low, v_high
  from private.joyheart_active_conversation_pair(p_conversation_id, v_actor) pair;
  if v_match is null then
    raise exception 'Conversation is unavailable' using errcode = '42501';
  end if;
  perform private.joyheart_lock_image_pair(v_actor, v_low, v_high, v_match);
  select pair.match_id into v_match
  from private.joyheart_active_conversation_pair(p_conversation_id, v_actor) pair;
  if v_match is null then
    raise exception 'Conversation is unavailable' using errcode = '42501';
  end if;
  if p_reply_to_message_id is not null and not exists (
    select 1 from public.messages replied
    where replied.id = p_reply_to_message_id
      and replied.conversation_id = p_conversation_id
  ) then
    raise exception 'The replied-to message is unavailable' using errcode = '42501';
  end if;
  perform 1
  from public.conversation_media media
  where media.id = any (p_media_ids)
    and media.owner_id = v_actor
    and media.conversation_id = p_conversation_id
    and media.status = 'pending'
    and media.message_id is null
  for update;
  select pg_catalog.count(*) into v_count
  from public.conversation_media media
  where media.id = any (p_media_ids)
    and media.owner_id = v_actor
    and media.conversation_id = p_conversation_id
    and media.status = 'pending'
    and media.message_id is null;
  if v_count <> pg_catalog.cardinality(p_media_ids) then
    raise exception 'JOYHEART_IMAGE_NOT_READY' using errcode = '42501';
  end if;
  insert into public.messages (conversation_id, sender_id, body, reply_to_message_id)
  values (p_conversation_id, v_actor, v_body, p_reply_to_message_id)
  returning id into v_message_id;
  update public.conversation_media media
  set message_id = v_message_id,
      status = 'ready',
      position = src.ordinality::integer,
      ready_at = pg_catalog.now(),
      expires_at = null
  from pg_catalog.unnest(p_media_ids) with ordinality as src(id, ordinality)
  where media.id = src.id;
  update public.conversations
  set last_message_at = pg_catalog.now()
  where id = p_conversation_id;
  return v_message_id;
end;
$$;

alter function private.joyheart_commit_image_message(uuid, text, uuid[], uuid) owner to postgres;
revoke all on function private.joyheart_commit_image_message(uuid, text, uuid[], uuid) from public, anon, authenticated;

create or replace function private.joyheart_list_conversation_images(
  p_conversation_id uuid,
  p_before_created_at timestamptz default null,
  p_before_id uuid default null
)
returns table (
  id uuid,
  message_id uuid,
  "position" integer,
  width integer,
  height integer,
  created_at timestamptz,
  caption text
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_actor uuid := auth.uid();
begin
  if v_actor is null or p_conversation_id is null then
    return;
  end if;
  if (p_before_created_at is null) <> (p_before_id is null) then
    return;
  end if;
  if not exists (
    select 1 from private.joyheart_active_conversation_pair(p_conversation_id, v_actor)
  ) then
    return;
  end if;
  return query
  select media.id, media.message_id, media.position, media.width, media.height, message.created_at, message.body
  from public.conversation_media media
  join public.messages message on message.id = media.message_id
  where media.conversation_id = p_conversation_id
    and media.status = 'ready'
    and message.deleted_at is null
    and (
      p_before_created_at is null
      or (message.created_at, media.id) < (p_before_created_at, p_before_id)
    )
  order by message.created_at desc, media.id desc
  limit 50;
end;
$$;

alter function private.joyheart_list_conversation_images(uuid, timestamptz, uuid) owner to postgres;
revoke all on function private.joyheart_list_conversation_images(uuid, timestamptz, uuid) from public, anon, authenticated;

create or replace function private.joyheart_conversation_image_access(p_user_id uuid, p_media_id uuid, p_variant text)
returns table (storage_bucket text, object_path text)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_bucket text;
  v_path text;
  v_thumb text;
  v_conversation uuid;
begin
  if p_user_id is null or p_variant not in ('image', 'thumb') then
    return;
  end if;
  select media.storage_bucket, media.storage_path, media.thumb_path, media.conversation_id
    into v_bucket, v_path, v_thumb, v_conversation
  from public.conversation_media media
  join public.messages message on message.id = media.message_id
  where media.id = p_media_id
    and media.status = 'ready'
    and message.deleted_at is null;
  if v_conversation is null or not exists (
    select 1 from private.joyheart_active_conversation_pair(v_conversation, p_user_id)
  ) then
    return;
  end if;
  storage_bucket := v_bucket;
  object_path := case when p_variant = 'thumb' then v_thumb else v_path end;
  if object_path is null then
    return;
  end if;
  return next;
end;
$$;

alter function private.joyheart_conversation_image_access(uuid, uuid, text) owner to postgres;
revoke all on function private.joyheart_conversation_image_access(uuid, uuid, text) from public, anon, authenticated;

create or replace function private.joyheart_staff_role_for(p_user_id uuid)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select assignment.role
  from public.staff_roles assignment
  where assignment.user_id = p_user_id
    and assignment.is_active is true
    and assignment.role in ('moderator', 'admin', 'super_admin')
    and private.joyheart_account_can_hold_staff(p_user_id);
$$;

alter function private.joyheart_staff_role_for(uuid) owner to postgres;
revoke all on function private.joyheart_staff_role_for(uuid) from public, anon, authenticated;

create or replace function private.joyheart_report_image_access(p_user_id uuid, p_report_id uuid, p_media_id uuid)
returns table (access text, storage_bucket text, object_path text)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_role text := private.joyheart_staff_role_for(p_user_id);
  v_message uuid;
  v_deleted timestamptz;
  v_status text;
  v_bucket text;
  v_path text;
  v_evidence_message uuid;
  v_evidence_path text;
  v_evidence_status text;
begin
  if v_role is null or p_report_id is null or p_media_id is null then
    return;
  end if;
  select report.message_id into v_message
  from public.member_reports report
  where report.id = p_report_id;
  -- A report that is not attached to one message cannot expose conversation images.
  if v_message is null then
    return;
  end if;
  select media.status, media.storage_bucket, media.storage_path, message.deleted_at
    into v_status, v_bucket, v_path, v_deleted
  from public.conversation_media media
  join public.messages message on message.id = media.message_id
  where media.id = p_media_id
    and media.message_id = v_message;
  if v_status = 'ready' and v_deleted is null and v_path is not null then
    access := 'live';
    storage_bucket := v_bucket;
    object_path := v_path;
    return next;
    return;
  end if;
  if v_role is distinct from 'super_admin' then
    return;
  end if;
  select evidence.evidence_bucket, evidence.evidence_path, evidence.copy_status, evidence.message_id
    into v_bucket, v_evidence_path, v_evidence_status, v_evidence_message
  from private.joyheart_media_evidence evidence
  where evidence.report_id = p_report_id
    and evidence.media_id = p_media_id
    and evidence.message_id = v_message;
  if v_evidence_message is distinct from v_message
     or v_evidence_status is distinct from 'complete'
     or v_evidence_path is null then
    return;
  end if;
  if not exists (
    select 1
    from public.conversation_media media
    where media.id = p_media_id
      and media.message_id = v_message
  ) then
    return;
  end if;
  access := 'evidence';
  storage_bucket := v_bucket;
  object_path := v_evidence_path;
  return next;
end;
$$;

alter function private.joyheart_report_image_access(uuid, uuid, uuid) owner to postgres;
revoke all on function private.joyheart_report_image_access(uuid, uuid, uuid) from public, anon, authenticated;

create or replace function private.joyheart_authorize_conversation_image(p_media_id uuid, p_variant text)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select case
    when exists (
      select 1 from private.joyheart_conversation_image_access(auth.uid(), p_media_id, p_variant)
    ) then p_variant
    else 'denied'
  end;
$$;

alter function private.joyheart_authorize_conversation_image(uuid, text) owner to postgres;
revoke all on function private.joyheart_authorize_conversation_image(uuid, text) from public, anon, authenticated;

create or replace function private.joyheart_authorize_report_image(p_report_id uuid, p_media_id uuid)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(
    (select access from private.joyheart_report_image_access(auth.uid(), p_report_id, p_media_id) limit 1),
    'denied'::text
  );
$$;

alter function private.joyheart_authorize_report_image(uuid, uuid) owner to postgres;
revoke all on function private.joyheart_authorize_report_image(uuid, uuid) from public, anon, authenticated;

create or replace function private.joyheart_list_report_images(p_report_id uuid)
returns table (media_id uuid, message_id uuid, width integer, height integer, "position" integer)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_actor uuid := auth.uid();
  v_role text := private.joyheart_staff_role_for(v_actor);
  v_message uuid;
begin
  if v_role is null or p_report_id is null then
    return;
  end if;
  select report.message_id into v_message
  from public.member_reports report
  where report.id = p_report_id;
  if v_message is null then
    return;
  end if;
  return query
  select media.id, media.message_id, media.width, media.height, media.position
  from public.conversation_media media
  where media.message_id = v_message
    and (
      (
        media.status = 'ready'
        and exists (
          select 1
          from public.messages message
          where message.id = v_message
            and message.deleted_at is null
        )
      )
      or (v_role = 'super_admin' and media.status = 'withdrawn')
    )
  order by media.created_at, media.position nulls last, media.id;
end;
$$;

alter function private.joyheart_list_report_images(uuid) owner to postgres;
revoke all on function private.joyheart_list_report_images(uuid) from public, anon, authenticated;

create or replace function private.joyheart_hold_report_media(p_report_id uuid, p_message_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_media record;
  v_nonce text;
begin
  if p_report_id is null or p_message_id is null then
    return;
  end if;
  for v_media in
    select media.id, media.message_id, media.conversation_id, media.sha256_hex
    from public.conversation_media media
    where media.message_id = p_message_id
      and media.status in ('ready', 'withdrawn')
      and media.sha256_hex is not null
  loop
    v_nonce := pg_catalog.replace(pg_catalog.gen_random_uuid()::text, '-', '');
    insert into private.joyheart_media_evidence (
      report_id, media_id, message_id, conversation_id, source_sha256, evidence_path, copy_status
    )
    values (
      p_report_id,
      v_media.id,
      v_media.message_id,
      v_media.conversation_id,
      v_media.sha256_hex,
      p_report_id::text || '/' || v_media.id::text || '.' || v_nonce || '.webp',
      'held'
    )
    on conflict (report_id, media_id) do nothing;
  end loop;
end;
$$;

alter function private.joyheart_hold_report_media(uuid, uuid) owner to postgres;
revoke all on function private.joyheart_hold_report_media(uuid, uuid) from public, anon, authenticated;

create or replace function private.joyheart_report_member(
  p_reported_id uuid,
  p_reason text,
  p_conversation_id uuid default null,
  p_message_id uuid default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := auth.uid();
  v_report_id uuid;
begin
  if v_actor is null then raise exception 'Authentication required' using errcode = '42501'; end if;
  if p_reported_id is null or p_reported_id = v_actor then raise exception 'Invalid member' using errcode = '22023'; end if;
  if p_reason is null or pg_catalog.char_length(pg_catalog.btrim(p_reason)) not between 3 and 1000 then
    raise exception 'Please provide a short report reason' using errcode = '22023';
  end if;
  if p_conversation_id is not null and not exists (
    select 1
    from public.conversations c
    join public.profile_matches m on m.id = c.match_id
    where c.id = p_conversation_id
      and v_actor in (m.member_low, m.member_high)
      and p_reported_id in (m.member_low, m.member_high)
      and p_reported_id <> v_actor
  ) then
    raise exception 'The selected conversation is unavailable' using errcode = '42501';
  end if;
  if p_message_id is not null and (
    p_conversation_id is null or not exists (
      select 1 from public.messages msg
      where msg.id = p_message_id
        and msg.conversation_id = p_conversation_id
        and msg.sender_id = p_reported_id
    )
  ) then
    raise exception 'The selected message is unavailable' using errcode = '42501';
  end if;
  if p_message_id is not null then
    perform 1 from public.messages message where message.id = p_message_id for share;
  end if;
  insert into public.member_reports (reporter_id, reported_id, reason, conversation_id, message_id)
  values (v_actor, p_reported_id, pg_catalog.btrim(p_reason), p_conversation_id, p_message_id)
  returning id into v_report_id;
  if p_message_id is not null then
    perform private.joyheart_hold_report_media(v_report_id, p_message_id);
  end if;
  return v_report_id;
end;
$$;

alter function private.joyheart_report_member(uuid, text, uuid, uuid) owner to postgres;
revoke all on function private.joyheart_report_member(uuid, text, uuid, uuid) from public, anon;
grant execute on function private.joyheart_report_member(uuid, text, uuid, uuid) to authenticated;

create or replace function private.joyheart_delete_message(p_message_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := auth.uid();
  v_conversation uuid;
begin
  if v_actor is null then raise exception 'Authentication required' using errcode = '42501'; end if;
  select conversation_id into v_conversation
  from public.messages
  where id = p_message_id
    and sender_id = v_actor
    and deleted_at is null
    and created_at > pg_catalog.now() - interval '24 hours'
  for update;
  if v_conversation is null then raise exception 'This message can no longer be deleted' using errcode = '42501'; end if;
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
  insert into private.joyheart_message_evidence (
    message_id, conversation_id, sender_id, original_body, original_created_at, deleted_at
  )
  select id, conversation_id, sender_id, body, created_at, pg_catalog.now()
  from public.messages
  where id = p_message_id
  on conflict (message_id) do nothing;
  update public.messages
  set body = '[This message was deleted]',
      deleted_at = pg_catalog.now()
  where id = p_message_id;
  update public.conversation_media
  set status = 'withdrawn',
      withdrawn_at = pg_catalog.now(),
      expires_at = pg_catalog.now() + interval '30 days'
  where message_id = p_message_id
    and status = 'ready';
end;
$$;

alter function private.joyheart_delete_message(uuid) owner to postgres;
revoke all on function private.joyheart_delete_message(uuid) from public, anon;
grant execute on function private.joyheart_delete_message(uuid) to authenticated;

create or replace function private.joyheart_report_evidence_pending(p_report_id uuid)
returns integer
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_actor uuid := auth.uid();
  v_count integer;
begin
  if v_actor is null or p_report_id is null then
    return 0;
  end if;
  if not exists (
    select 1 from public.member_reports report
    where report.id = p_report_id
      and report.reporter_id = v_actor
  ) and private.joyheart_staff_role_for(v_actor) is distinct from 'super_admin' then
    return 0;
  end if;
  select pg_catalog.count(*)::integer into v_count
  from private.joyheart_media_evidence evidence
  where evidence.report_id = p_report_id
    and evidence.copy_status in ('held', 'copying');
  return coalesce(v_count, 0);
end;
$$;

alter function private.joyheart_report_evidence_pending(uuid) owner to postgres;
revoke all on function private.joyheart_report_evidence_pending(uuid) from public, anon, authenticated;

create or replace function private.joyheart_claim_media_evidence_copy(p_report_id uuid)
returns table (
  evidence_report_id uuid,
  media_id uuid,
  source_bucket text,
  source_path text,
  evidence_bucket text,
  evidence_path text,
  source_sha256 text,
  copy_status text
)
language plpgsql
security definer
set search_path = ''
as $$
begin
  return query
  with claimed as (
    update private.joyheart_media_evidence evidence
    set copy_status = 'copying',
        copy_attempts = evidence.copy_attempts + 1,
        claimed_at = pg_catalog.now()
    where evidence.report_id = p_report_id
      and evidence.copy_status = 'held'
      and evidence.copy_attempts < 5
    returning evidence.*
  )
  select claimed.report_id, claimed.media_id, media.storage_bucket, media.storage_path,
         claimed.evidence_bucket, claimed.evidence_path, claimed.source_sha256, claimed.copy_status
  from claimed
  join public.conversation_media media on media.id = claimed.media_id;
end;
$$;

alter function private.joyheart_claim_media_evidence_copy(uuid) owner to postgres;
revoke all on function private.joyheart_claim_media_evidence_copy(uuid) from public, anon, authenticated;

create or replace function private.joyheart_resume_media_evidence_copy(p_report_id uuid)
returns table (
  evidence_report_id uuid,
  media_id uuid,
  source_bucket text,
  source_path text,
  evidence_bucket text,
  evidence_path text,
  source_sha256 text,
  copy_status text
)
language sql
stable
security definer
set search_path = ''
as $$
  select evidence.report_id, evidence.media_id, media.storage_bucket, media.storage_path,
         evidence.evidence_bucket, evidence.evidence_path, evidence.source_sha256, evidence.copy_status
  from private.joyheart_media_evidence evidence
  join public.conversation_media media on media.id = evidence.media_id
  where evidence.report_id = p_report_id
    and evidence.copy_status = 'copying';
$$;

alter function private.joyheart_resume_media_evidence_copy(uuid) owner to postgres;
revoke all on function private.joyheart_resume_media_evidence_copy(uuid) from public, anon, authenticated;

create or replace function private.joyheart_finish_media_evidence_copy(p_report_id uuid, p_media_id uuid, p_sha256_hex text)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row private.joyheart_media_evidence%rowtype;
begin
  select * into v_row
  from private.joyheart_media_evidence evidence
  where evidence.report_id = p_report_id
    and evidence.media_id = p_media_id
  for update;
  if v_row.report_id is null then
    raise exception 'JOYHEART_EVIDENCE_NOT_FOUND' using errcode = 'P0002';
  end if;
  if v_row.copy_status = 'complete' and v_row.source_sha256 = p_sha256_hex then
    return 'already_complete';
  end if;
  if v_row.copy_status is distinct from 'copying' or p_sha256_hex is distinct from v_row.source_sha256 then
    raise exception 'JOYHEART_EVIDENCE_HASH_MISMATCH' using errcode = '23514';
  end if;
  update private.joyheart_media_evidence
  set copy_status = 'complete',
      copied_at = pg_catalog.now()
  where report_id = p_report_id
    and media_id = p_media_id;
  return 'complete';
end;
$$;

alter function private.joyheart_finish_media_evidence_copy(uuid, uuid, text) owner to postgres;
revoke all on function private.joyheart_finish_media_evidence_copy(uuid, uuid, text) from public, anon, authenticated;

create or replace function private.joyheart_release_media_evidence_copy(p_report_id uuid, p_media_id uuid)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_attempts integer;
  v_status text;
begin
  select copy_attempts, copy_status into v_attempts, v_status
  from private.joyheart_media_evidence
  where report_id = p_report_id and media_id = p_media_id
  for update;
  if v_status = 'complete' then
    return 'already_complete';
  end if;
  if v_status is distinct from 'copying' then
    return 'left_' || coalesce(v_status, 'missing');
  end if;
  if v_attempts >= 5 then
    update private.joyheart_media_evidence
    set copy_status = 'failed'
    where report_id = p_report_id and media_id = p_media_id;
    return 'failed';
  end if;
  update private.joyheart_media_evidence
  set copy_status = 'held'
  where report_id = p_report_id and media_id = p_media_id;
  return 'returned_to_held';
end;
$$;

alter function private.joyheart_release_media_evidence_copy(uuid, uuid) owner to postgres;
revoke all on function private.joyheart_release_media_evidence_copy(uuid, uuid) from public, anon, authenticated;

create or replace function private.joyheart_list_expired_media(p_limit integer)
returns table (id uuid, storage_bucket text, storage_path text, thumb_path text)
language sql
stable
security definer
set search_path = ''
as $$
  select media.id, media.storage_bucket, media.storage_path, media.thumb_path
  from public.conversation_media media
  where media.expires_at is not null
    and media.expires_at < pg_catalog.now()
    and (
      media.status in ('receiving', 'pending', 'rejected', 'abandoned')
      or (
        media.status = 'withdrawn'
        and not exists (
          select 1
          from private.joyheart_media_evidence evidence
          where evidence.media_id = media.id
            and evidence.copy_status in ('held', 'copying', 'failed')
        )
      )
    )
  order by media.expires_at, media.id
  limit least(greatest(coalesce(p_limit, 20), 1), 50);
$$;

alter function private.joyheart_list_expired_media(integer) owner to postgres;
revoke all on function private.joyheart_list_expired_media(integer) from public, anon, authenticated;

create or replace function private.joyheart_delete_expired_media(p_ids uuid[])
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_count integer;
begin
  delete from public.conversation_media media
  where media.id = any (p_ids)
    and media.expires_at is not null
    and media.expires_at < pg_catalog.now()
    and media.status in ('receiving', 'pending', 'rejected', 'abandoned', 'withdrawn')
    and not exists (
      select 1
      from private.joyheart_media_evidence evidence
      where evidence.media_id = media.id
        and evidence.copy_status in ('held', 'copying', 'failed')
    );
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

alter function private.joyheart_delete_expired_media(uuid[]) owner to postgres;
revoke all on function private.joyheart_delete_expired_media(uuid[]) from public, anon, authenticated;

-- Public member entry points. Private bodies stay revoked from authenticated.
create or replace function public.joyheart_prepare_image_upload(p_conversation_id uuid, p_idempotency_key uuid)
returns uuid language sql security definer set search_path = ''
as $$ select private.joyheart_prepare_image_upload(p_conversation_id, p_idempotency_key); $$;

create or replace function public.joyheart_abandon_image_upload(p_media_id uuid)
returns void language sql security definer set search_path = ''
as $$ select private.joyheart_abandon_image_upload(p_media_id); $$;

create or replace function public.joyheart_commit_image_message(
  p_conversation_id uuid, p_caption text, p_media_ids uuid[], p_reply_to_message_id uuid default null
)
returns uuid language sql security definer set search_path = ''
as $$ select private.joyheart_commit_image_message(p_conversation_id, p_caption, p_media_ids, p_reply_to_message_id); $$;

create or replace function public.joyheart_list_conversation_images(
  p_conversation_id uuid, p_before_created_at timestamptz default null, p_before_id uuid default null
)
returns table (id uuid, message_id uuid, "position" integer, width integer, height integer, created_at timestamptz, caption text)
language sql stable security definer set search_path = ''
as $$ select * from private.joyheart_list_conversation_images(p_conversation_id, p_before_created_at, p_before_id); $$;

create or replace function public.joyheart_authorize_conversation_image(p_media_id uuid, p_variant text)
returns text language sql stable security definer set search_path = ''
as $$ select private.joyheart_authorize_conversation_image(p_media_id, p_variant); $$;

create or replace function public.joyheart_authorize_report_image(p_report_id uuid, p_media_id uuid)
returns text language sql stable security definer set search_path = ''
as $$ select private.joyheart_authorize_report_image(p_report_id, p_media_id); $$;

create or replace function public.joyheart_list_report_images(p_report_id uuid)
returns table (media_id uuid, message_id uuid, width integer, height integer, "position" integer)
language sql stable security definer set search_path = ''
as $$ select * from private.joyheart_list_report_images(p_report_id); $$;

create or replace function public.joyheart_report_evidence_pending(p_report_id uuid)
returns integer language sql stable security definer set search_path = ''
as $$ select private.joyheart_report_evidence_pending(p_report_id); $$;

-- Service-role entry points. Authenticated cannot execute these.
create or replace function public.joyheart_media_upload_target(p_media_id uuid, p_owner_id uuid)
returns table (storage_bucket text, storage_path text, thumb_path text)
language sql security definer set search_path = ''
as $$ select * from private.joyheart_media_upload_target(p_media_id, p_owner_id); $$;

create or replace function public.joyheart_media_pending_resume(p_media_id uuid, p_owner_id uuid, p_conversation_id uuid)
returns table (
  media_id uuid,
  width integer,
  height integer,
  byte_size integer,
  sha256_hex text,
  storage_bucket text,
  storage_path text,
  thumb_path text
)
language sql
stable
security definer
set search_path = ''
as $$ select * from private.joyheart_media_pending_resume(p_media_id, p_owner_id, p_conversation_id); $$;

create or replace function public.joyheart_complete_image_upload(p_media_id uuid, p_owner_id uuid, p_byte_size integer, p_width integer, p_height integer, p_sha256_hex text)
returns void language sql security definer set search_path = ''
as $$ select private.joyheart_complete_image_upload(p_media_id, p_owner_id, p_byte_size, p_width, p_height, p_sha256_hex); $$;

create or replace function public.joyheart_fail_image_upload(p_media_id uuid, p_owner_id uuid, p_code text)
returns void language sql security definer set search_path = ''
as $$ select private.joyheart_fail_image_upload(p_media_id, p_owner_id, p_code); $$;

create or replace function public.joyheart_conversation_image_location(p_user_id uuid, p_media_id uuid, p_variant text)
returns table (storage_bucket text, object_path text)
language sql stable security definer set search_path = ''
as $$ select * from private.joyheart_conversation_image_access(p_user_id, p_media_id, p_variant); $$;

create or replace function public.joyheart_report_image_location(p_user_id uuid, p_report_id uuid, p_media_id uuid)
returns table (access text, storage_bucket text, object_path text)
language sql stable security definer set search_path = ''
as $$ select * from private.joyheart_report_image_access(p_user_id, p_report_id, p_media_id); $$;

create or replace function public.joyheart_claim_media_evidence_copy(p_report_id uuid)
returns table (evidence_report_id uuid, media_id uuid, source_bucket text, source_path text, evidence_bucket text, evidence_path text, source_sha256 text, copy_status text)
language sql security definer set search_path = ''
as $$ select * from private.joyheart_claim_media_evidence_copy(p_report_id); $$;

create or replace function public.joyheart_resume_media_evidence_copy(p_report_id uuid)
returns table (evidence_report_id uuid, media_id uuid, source_bucket text, source_path text, evidence_bucket text, evidence_path text, source_sha256 text, copy_status text)
language sql stable security definer set search_path = ''
as $$ select * from private.joyheart_resume_media_evidence_copy(p_report_id); $$;

create or replace function public.joyheart_finish_media_evidence_copy(p_report_id uuid, p_media_id uuid, p_sha256_hex text)
returns text language sql security definer set search_path = ''
as $$ select private.joyheart_finish_media_evidence_copy(p_report_id, p_media_id, p_sha256_hex); $$;

create or replace function public.joyheart_release_media_evidence_copy(p_report_id uuid, p_media_id uuid)
returns text language sql security definer set search_path = ''
as $$ select private.joyheart_release_media_evidence_copy(p_report_id, p_media_id); $$;

create or replace function public.joyheart_list_expired_media(p_limit integer)
returns table (id uuid, storage_bucket text, storage_path text, thumb_path text)
language sql stable security definer set search_path = ''
as $$ select * from private.joyheart_list_expired_media(p_limit); $$;

create or replace function public.joyheart_delete_expired_media(p_ids uuid[])
returns integer language sql security definer set search_path = ''
as $$ select private.joyheart_delete_expired_media(p_ids); $$;

do $$
declare
  v_name text;
  v_member text[] := array[
    'public.joyheart_prepare_image_upload(uuid,uuid)',
    'public.joyheart_abandon_image_upload(uuid)',
    'public.joyheart_commit_image_message(uuid,text,uuid[],uuid)',
    'public.joyheart_list_conversation_images(uuid,timestamptz,uuid)',
    'public.joyheart_authorize_conversation_image(uuid,text)',
    'public.joyheart_authorize_report_image(uuid,uuid)',
    'public.joyheart_list_report_images(uuid)',
    'public.joyheart_report_evidence_pending(uuid)'
  ];
  v_service text[] := array[
    'public.joyheart_media_upload_target(uuid,uuid)',
    'public.joyheart_media_pending_resume(uuid,uuid,uuid)',
    'public.joyheart_complete_image_upload(uuid,uuid,integer,integer,integer,text)',
    'public.joyheart_fail_image_upload(uuid,uuid,text)',
    'public.joyheart_conversation_image_location(uuid,uuid,text)',
    'public.joyheart_report_image_location(uuid,uuid,uuid)',
    'public.joyheart_claim_media_evidence_copy(uuid)',
    'public.joyheart_resume_media_evidence_copy(uuid)',
    'public.joyheart_finish_media_evidence_copy(uuid,uuid,text)',
    'public.joyheart_release_media_evidence_copy(uuid,uuid)',
    'public.joyheart_list_expired_media(integer)',
    'public.joyheart_delete_expired_media(uuid[])'
  ];
begin
  if not exists (select 1 from pg_catalog.pg_roles where rolname = 'service_role') then
    create role service_role nologin;
  end if;
  if not exists (select 1 from pg_catalog.pg_roles where rolname = 'authenticated') then
    create role authenticated nologin;
  end if;
  foreach v_name in array v_member loop
    execute format('revoke all on function %s from public, anon', v_name);
    execute format('grant execute on function %s to authenticated', v_name);
  end loop;
  foreach v_name in array v_service loop
    execute format('revoke all on function %s from public, anon, authenticated', v_name);
    execute format('grant execute on function %s to service_role', v_name);
  end loop;
end
$$;

-- Preserve the existing member entry points for delete and report.
create or replace function public.joyheart_delete_message(p_message_id uuid)
returns void language sql security invoker set search_path = '' as $$
  select private.joyheart_delete_message(p_message_id);
$$;

create or replace function public.joyheart_report_member(
  p_reported_id uuid, p_reason text, p_conversation_id uuid default null, p_message_id uuid default null
)
returns uuid language sql security invoker set search_path = '' as $$
  select private.joyheart_report_member(p_reported_id, p_reason, p_conversation_id, p_message_id);
$$;

revoke all on function public.joyheart_delete_message(uuid) from public, anon;
grant execute on function public.joyheart_delete_message(uuid) to authenticated;
revoke all on function public.joyheart_report_member(uuid, text, uuid, uuid) from public, anon;
grant execute on function public.joyheart_report_member(uuid, text, uuid, uuid) to authenticated;

-- Private buckets only when Supabase storage exists. No member policies are added.
do $$
begin
  if to_regclass('storage.buckets') is not null then
    insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
    values
      ('joyheart-conversation-media', 'joyheart-conversation-media', false, 5242880, array['image/webp']),
      ('joyheart-media-evidence', 'joyheart-media-evidence', false, 5242880, array['image/webp'])
    on conflict (id) do update
    set public = false,
        file_size_limit = excluded.file_size_limit,
        allowed_mime_types = excluded.allowed_mime_types;
  end if;
end
$$;
