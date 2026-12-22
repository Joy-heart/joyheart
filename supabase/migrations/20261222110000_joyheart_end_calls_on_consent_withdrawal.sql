-- End live calls immediately when either member withdraws the consent required
-- by the active call. This is additive and must be applied only after review.
begin;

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

commit;
