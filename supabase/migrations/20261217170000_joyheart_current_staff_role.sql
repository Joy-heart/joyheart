-- Return only the signed-in account's own active staff role.
-- Does not read or change other staff rows, and does not trust a client-supplied role.

create or replace function private.joyheart_current_staff_role()
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select assignment.role
  from public.staff_roles assignment
  where assignment.user_id = auth.uid()
    and assignment.is_active is true
    and assignment.role in ('moderator', 'admin', 'super_admin')
    and private.joyheart_account_can_hold_staff(assignment.user_id);
$$;
alter function private.joyheart_current_staff_role() owner to postgres;
revoke all on function private.joyheart_current_staff_role() from public, anon, authenticated;

create or replace function public.joyheart_current_staff_role()
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select private.joyheart_current_staff_role();
$$;
alter function public.joyheart_current_staff_role() owner to postgres;
revoke all on function public.joyheart_current_staff_role() from public, anon, authenticated;
grant execute on function public.joyheart_current_staff_role() to authenticated;
