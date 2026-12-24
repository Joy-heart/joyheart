-- Message delivery acknowledgements.
-- Apply only after explicit approval; this migration does not change production.
-- delivered_at means the recipient's authenticated conversation client acknowledged
-- receipt. It is intentionally separate from read_at (the recipient opened the chat).

alter table public.messages
  add column if not exists delivered_at timestamptz;

create index if not exists messages_conversation_undelivered_idx
  on public.messages(conversation_id, created_at)
  where delivered_at is null and deleted_at is null;

create or replace function private.joyheart_mark_conversation_delivered(p_conversation_id uuid)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := auth.uid();
  v_updated integer;
begin
  if v_actor is null then
    raise exception 'Authentication required';
  end if;

  if not exists (
    select 1
    from public.conversations c
    join public.profile_matches m on m.id = c.match_id
    where c.id = p_conversation_id
      and m.status = 'active'
      and v_actor in (m.member_low, m.member_high)
      and not exists (
        select 1
        from public.profile_blocks b
        where (b.blocker_id = v_actor and b.blocked_id = case
          when m.member_low = v_actor then m.member_high else m.member_low end)
           or (b.blocker_id = case
          when m.member_low = v_actor then m.member_high else m.member_low end
          and b.blocked_id = v_actor)
      )
  ) then
    raise exception 'Conversation is unavailable';
  end if;

  update public.messages
  set delivered_at = pg_catalog.now()
  where conversation_id = p_conversation_id
    and sender_id <> v_actor
    and delivered_at is null
    and deleted_at is null;

  get diagnostics v_updated = row_count;
  return v_updated;
end;
$$;

alter function private.joyheart_mark_conversation_delivered(uuid) owner to postgres;
revoke all on function private.joyheart_mark_conversation_delivered(uuid) from public, anon;
grant execute on function private.joyheart_mark_conversation_delivered(uuid) to authenticated;

create or replace function public.joyheart_mark_conversation_delivered(p_conversation_id uuid)
returns integer
language sql
security invoker
set search_path = ''
as $$
  select private.joyheart_mark_conversation_delivered(p_conversation_id);
$$;

revoke all on function public.joyheart_mark_conversation_delivered(uuid) from public, anon;
grant execute on function public.joyheart_mark_conversation_delivered(uuid) to authenticated;
