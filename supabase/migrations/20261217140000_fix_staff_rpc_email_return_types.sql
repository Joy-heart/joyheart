-- Fix staff directory RPC return types: auth.users.email is varchar(255), not text.
-- Explicit casts keep the declared RPC contract stable without changing access controls.

create or replace function private.joyheart_list_staff_roles()
returns table (
  user_id uuid,
  email text,
  role text,
  is_active boolean,
  appointed_at timestamptz
)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null or not private.joyheart_is_active_super_admin() then
    raise exception 'JOYHEART_SUPER_ADMIN_REQUIRED' using errcode = '42501';
  end if;
  return query
  select assignment.user_id,
         account.email::text,
         assignment.role,
         assignment.is_active,
         assignment.created_at
  from public.staff_roles assignment
  join auth.users account on account.id = assignment.user_id
  order by assignment.created_at asc, account.email asc;
end;
$$;
alter function private.joyheart_list_staff_roles() owner to postgres;
revoke all on function private.joyheart_list_staff_roles() from public, anon, authenticated;

create or replace function private.joyheart_list_staff_role_audit()
returns table (
  id bigint,
  actor_email text,
  target_email text,
  action text,
  previous_role text,
  new_role text,
  previous_active boolean,
  new_active boolean,
  created_at timestamptz
)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null or not private.joyheart_is_active_super_admin() then
    raise exception 'JOYHEART_SUPER_ADMIN_REQUIRED' using errcode = '42501';
  end if;
  return query
  select
    entry.id,
    actor.email::text,
    target.email::text,
    entry.action,
    entry.previous_role,
    entry.new_role,
    entry.previous_active,
    entry.new_active,
    entry.created_at
  from public.staff_role_audit entry
  left join auth.users actor on actor.id = entry.actor_id
  left join auth.users target on target.id = entry.target_id
  order by entry.created_at desc, entry.id desc
  limit 100;
end;
$$;
alter function private.joyheart_list_staff_role_audit() owner to postgres;
revoke all on function private.joyheart_list_staff_role_audit() from public, anon, authenticated;
