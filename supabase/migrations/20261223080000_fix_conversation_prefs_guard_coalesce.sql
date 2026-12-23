-- Repair the conversation preference guard installed by
-- 20261218140000_joyheart_conversation_member_prefs.sql.
-- COALESCE is SQL syntax, not a schema-qualified function in pg_catalog.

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
  new.list_label := pg_catalog.nullif(pg_catalog.btrim(coalesce(new.list_label, '')), '');
  if new.list_label is not null and pg_catalog.char_length(new.list_label) > 40 then
    raise exception 'JOYHEART_LIST_LABEL' using errcode = '22023';
  end if;
  if new.notifications not in ('all', 'muted') or new.theme not in ('ivory', 'evening', 'dusk') then
    raise exception 'JOYHEART_CONVERSATION_PREF_VALUE' using errcode = '22023';
  end if;
  new.updated_at := pg_catalog.now();
  return new;
end;
$$;

alter function private.joyheart_guard_conversation_prefs() owner to postgres;
revoke all on function private.joyheart_guard_conversation_prefs() from public, anon;
grant execute on function private.joyheart_guard_conversation_prefs() to authenticated;
