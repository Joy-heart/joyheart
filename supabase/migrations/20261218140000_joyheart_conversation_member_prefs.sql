-- Per-member conversation organization. Do not apply to production until approved.
-- These rows never delete messages. Hiding history is a personal view cutoff.
-- Safety evidence and the other member's conversation stay unchanged.

create table if not exists public.conversation_member_prefs (
  user_id uuid not null references auth.users(id) on delete cascade,
  conversation_id uuid not null references public.conversations(id) on delete cascade,
  pinned_at timestamptz,
  favorited_at timestamptz,
  archived_at timestamptz,
  marked_unread_at timestamptz,
  list_label text,
  notifications text not null default 'all' check (notifications in ('all', 'muted')),
  theme text not null default 'ivory' check (theme in ('ivory', 'evening', 'dusk')),
  hidden_before timestamptz,
  milestone_visible boolean not null default false,
  safety_reminder_dismissed_at timestamptz,
  updated_at timestamptz not null default pg_catalog.now(),
  primary key (user_id, conversation_id),
  constraint conversation_member_prefs_label_length check (list_label is null or char_length(list_label) between 1 and 40)
);

alter table public.conversation_member_prefs enable row level security;
alter table public.conversation_member_prefs force row level security;

revoke all on public.conversation_member_prefs from public, anon, authenticated;
grant select, insert, update, delete on public.conversation_member_prefs to authenticated;

-- Active-match participation is rechecked through the existing conversation
-- policy. A member cannot store preferences for a conversation they cannot read.
drop policy if exists conversation_member_prefs_owner on public.conversation_member_prefs;
create policy conversation_member_prefs_owner
  on public.conversation_member_prefs
  for all
  to authenticated
  using (
    user_id = (select auth.uid())
    and exists (
      select 1 from public.conversations c
      where c.id = conversation_member_prefs.conversation_id
    )
  )
  with check (
    user_id = (select auth.uid())
    and exists (
      select 1 from public.conversations c
      where c.id = conversation_member_prefs.conversation_id
    )
  );

create or replace function private.joyheart_guard_conversation_prefs()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.user_id is distinct from auth.uid() then
    raise exception 'JOYHEART_CONVERSATION_PREFS_OWNER' using errcode = '42501';
  end if;
  if not exists (
    select 1
    from public.conversations c
    join public.profile_matches m on m.id = c.match_id
    where c.id = new.conversation_id
      and m.status = 'active'
      and new.user_id in (m.member_low, m.member_high)
  ) then
    raise exception 'JOYHEART_CONVERSATION_UNAVAILABLE' using errcode = '42501';
  end if;
  new.list_label = pg_catalog.nullif(pg_catalog.btrim(pg_catalog.coalesce(new.list_label, '')), '');
  if new.list_label is not null and pg_catalog.char_length(new.list_label) > 40 then
    raise exception 'JOYHEART_LIST_LABEL' using errcode = '22023';
  end if;
  if new.notifications not in ('all', 'muted') or new.theme not in ('ivory', 'evening', 'dusk') then
    raise exception 'JOYHEART_CONVERSATION_PREF_VALUE' using errcode = '22023';
  end if;
  new.updated_at = pg_catalog.now();
  return new;
end;
$$;

alter function private.joyheart_guard_conversation_prefs() owner to postgres;
revoke all on function private.joyheart_guard_conversation_prefs() from public, anon;
grant execute on function private.joyheart_guard_conversation_prefs() to authenticated;

drop trigger if exists conversation_member_prefs_guard on public.conversation_member_prefs;
create trigger conversation_member_prefs_guard
  before insert or update on public.conversation_member_prefs
  for each row execute function private.joyheart_guard_conversation_prefs();
