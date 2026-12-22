-- End live calls immediately when either member withdraws the consent required
-- by the active call. This is additive and must be applied only after review.
begin;

-- A caller may cancel a ringing invitation. The original V2 guard allowed
-- ringing -> active/rejected/missed but omitted the caller's explicit cancel
-- transition (ringing -> ended), which made the API cancellation path fail.
create or replace function private.joyheart_v2_write_guard()
returns trigger
language plpgsql
security definer
set search_path = ''
as $guard$
begin
  if current_setting('joyheart.v2_rpc_write', true) is distinct from 'on' then
    raise exception 'Use the approved conversation action' using errcode = '42501';
  end if;
  if tg_table_name = 'call_sessions' and tg_op = 'UPDATE' then
    if not (
      (old.status = 'ringing' and new.status in ('active', 'rejected', 'missed', 'ended'))
      or (old.status = 'active' and new.status = 'ended')
      or (old.status = new.status)
    ) then
      raise exception 'Invalid call-session transition' using errcode = '22023';
    end if;
  end if;
  if tg_op = 'DELETE' then
    return old;
  end if;
  return new;
end;
$guard$;
alter function private.joyheart_v2_write_guard() owner to postgres;
revoke all on function private.joyheart_v2_write_guard() from public, anon, authenticated, service_role;

create or replace function private.joyheart_end_calls_on_consent_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $consent$
declare
  v_conversation_id uuid;
  v_end_video_only boolean := false;
  v_end_all boolean := false;
begin
  if tg_op = 'DELETE' then
    v_conversation_id := old.conversation_id;
    v_end_all := old.permission in ('audio', 'video');
  else
    v_conversation_id := new.conversation_id;
    v_end_all := old.permission in ('audio', 'video') and new.permission = 'none';
    v_end_video_only := old.permission = 'video' and new.permission = 'audio';
  end if;

  if v_end_all or v_end_video_only then
    -- The call_sessions write guard permits only approved lifecycle writes.
    perform pg_catalog.set_config('joyheart.v2_rpc_write', 'on', true);

    update public.call_sessions
       set status = 'ended',
           updated_at = now(),
           ended_at = now()
     where conversation_id = v_conversation_id
       and status in ('ringing', 'active')
       and (v_end_all or call_type = 'video');
  end if;

  if tg_op = 'DELETE' then
    return old;
  end if;
  return new;
end;
$consent$;

alter function private.joyheart_end_calls_on_consent_change() owner to postgres;
revoke all on function private.joyheart_end_calls_on_consent_change() from public, anon, authenticated, service_role;

drop trigger if exists conversation_call_permissions_end_calls on public.conversation_call_permissions;
create trigger conversation_call_permissions_end_calls
after update of permission or delete on public.conversation_call_permissions
for each row
execute function private.joyheart_end_calls_on_consent_change();


-- Blocking or closing the underlying match must also terminate live media.
create or replace function private.joyheart_end_calls_for_block()
returns trigger
language plpgsql
security definer
set search_path = ''
as $block$
begin
  perform pg_catalog.set_config('joyheart.v2_rpc_write', 'on', true);
  update public.call_sessions
     set status = 'ended',
         updated_at = now(),
         ended_at = now()
   where status in ('ringing', 'active')
     and (
       (caller_id = new.blocker_id and callee_id = new.blocked_id)
       or (caller_id = new.blocked_id and callee_id = new.blocker_id)
     );
  return new;
end;
$block$;
alter function private.joyheart_end_calls_for_block() owner to postgres;
revoke all on function private.joyheart_end_calls_for_block() from public, anon, authenticated, service_role;

drop trigger if exists profile_blocks_end_live_calls on public.profile_blocks;
create trigger profile_blocks_end_live_calls
after insert on public.profile_blocks
for each row execute function private.joyheart_end_calls_for_block();

create or replace function private.joyheart_end_calls_for_inactive_match()
returns trigger
language plpgsql
security definer
set search_path = ''
as $match$
begin
  if old.status = 'active' and new.status <> 'active' then
    perform pg_catalog.set_config('joyheart.v2_rpc_write', 'on', true);
    update public.call_sessions s
       set status = 'ended',
           updated_at = now(),
           ended_at = now()
      from public.conversations c
     where c.id = s.conversation_id
       and c.match_id = new.id
       and s.status in ('ringing', 'active');
  end if;
  return new;
end;
$match$;
alter function private.joyheart_end_calls_for_inactive_match() owner to postgres;
revoke all on function private.joyheart_end_calls_for_inactive_match() from public, anon, authenticated, service_role;

drop trigger if exists profile_matches_end_live_calls on public.profile_matches;
create trigger profile_matches_end_live_calls
after update of status on public.profile_matches
for each row execute function private.joyheart_end_calls_for_inactive_match();

commit;
