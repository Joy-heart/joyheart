-- JoyHeart staff roles: super admin, admin, and moderator.
-- Only an active, verified, non-deleted, non-banned super admin can change roles.
-- The browser cannot supply the caller's identity or bypass the last-super-admin guard.

create schema if not exists private;
revoke all on schema private from public, anon;
grant usage on schema private to postgres;

do $$
declare
  constraint_name text;
begin
  for constraint_name in
    select con.conname
    from pg_catalog.pg_constraint con
    join pg_catalog.pg_class rel on rel.oid = con.conrelid
    join pg_catalog.pg_namespace nsp on nsp.oid = rel.relnamespace
    where nsp.nspname = 'public'
      and rel.relname = 'staff_roles'
      and con.contype = 'c'
      and pg_catalog.pg_get_constraintdef(con.oid) ilike '%role%'
  loop
    execute format('alter table public.staff_roles drop constraint %I', constraint_name);
  end loop;
end
$$;

alter table public.staff_roles
  add constraint staff_roles_role_check
  check (role in ('moderator', 'admin', 'super_admin'));

create table if not exists public.staff_role_audit (
  id bigint generated always as identity primary key,
  actor_id uuid,
  target_id uuid not null,
  action text not null,
  previous_role text,
  new_role text,
  previous_active boolean,
  new_active boolean,
  created_at timestamptz not null default pg_catalog.now(),
  constraint staff_role_audit_action_check
    check (action in ('assign', 'change', 'deactivate', 'reactivate', 'remove'))
);

alter table public.staff_role_audit enable row level security;
alter table public.staff_role_audit force row level security;
revoke all on table public.staff_role_audit from public, anon, authenticated;

do $$
declare
  audit_sequence text;
begin
  select pg_catalog.pg_get_serial_sequence('public.staff_role_audit', 'id') into audit_sequence;
  if audit_sequence is not null then
    execute format('revoke all on sequence %s from public, anon, authenticated', audit_sequence);
  end if;
end
$$;

create or replace function private.joyheart_staff_audit_immutable()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  raise exception 'JOYHEART_STAFF_AUDIT_IMMUTABLE' using errcode = '42501';
end;
$$;
alter function private.joyheart_staff_audit_immutable() owner to postgres;
revoke all on function private.joyheart_staff_audit_immutable() from public, anon, authenticated;

drop trigger if exists staff_role_audit_immutable on public.staff_role_audit;
create trigger staff_role_audit_immutable
  before update or delete on public.staff_role_audit
  for each row execute function private.joyheart_staff_audit_immutable();

drop trigger if exists staff_role_audit_immutable_truncate on public.staff_role_audit;
create trigger staff_role_audit_immutable_truncate
  before truncate on public.staff_role_audit
  for each statement execute function private.joyheart_staff_audit_immutable();

create or replace function private.joyheart_account_can_hold_staff(p_user uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from auth.users account
    where account.id = p_user
      and account.email_confirmed_at is not null
      and account.deleted_at is null
      and (account.banned_until is null or account.banned_until <= pg_catalog.now())
  );
$$;
alter function private.joyheart_account_can_hold_staff(uuid) owner to postgres;
revoke all on function private.joyheart_account_can_hold_staff(uuid) from public, anon, authenticated;

create or replace function private.joyheart_is_active_staff()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.staff_roles assignment
    where assignment.user_id = auth.uid()
      and assignment.is_active is true
      and assignment.role in ('moderator', 'admin', 'super_admin')
      and private.joyheart_account_can_hold_staff(assignment.user_id)
  );
$$;
alter function private.joyheart_is_active_staff() owner to postgres;
revoke all on function private.joyheart_is_active_staff() from public, anon;
grant execute on function private.joyheart_is_active_staff() to authenticated;

create or replace function public.joyheart_is_active_staff()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select private.joyheart_is_active_staff();
$$;
alter function public.joyheart_is_active_staff() owner to postgres;
revoke all on function public.joyheart_is_active_staff() from public, anon;
grant execute on function public.joyheart_is_active_staff() to authenticated;

create or replace function private.joyheart_is_active_super_admin()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.staff_roles assignment
    where assignment.user_id = auth.uid()
      and assignment.is_active is true
      and assignment.role = 'super_admin'
      and private.joyheart_account_can_hold_staff(assignment.user_id)
  );
$$;
alter function private.joyheart_is_active_super_admin() owner to postgres;
revoke all on function private.joyheart_is_active_super_admin() from public, anon, authenticated;

create or replace function public.joyheart_is_active_super_admin()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select private.joyheart_is_active_super_admin();
$$;
alter function public.joyheart_is_active_super_admin() owner to postgres;
revoke all on function public.joyheart_is_active_super_admin() from public, anon;
grant execute on function public.joyheart_is_active_super_admin() to authenticated;

create or replace function private.joyheart_record_staff_audit(
  p_actor uuid,
  p_target uuid,
  p_action text,
  p_previous_role text,
  p_new_role text,
  p_previous_active boolean,
  p_new_active boolean
)
returns void
language sql
security definer
set search_path = ''
as $$
  insert into public.staff_role_audit (
    actor_id, target_id, action, previous_role, new_role, previous_active, new_active
  ) values (
    p_actor, p_target, p_action, p_previous_role, p_new_role, p_previous_active, p_new_active
  );
$$;
alter function private.joyheart_record_staff_audit(uuid, uuid, text, text, text, boolean, boolean) owner to postgres;
revoke all on function private.joyheart_record_staff_audit(uuid, uuid, text, text, text, boolean, boolean)
  from public, anon, authenticated;

create or replace function private.joyheart_manage_staff(
  p_action text,
  p_role text,
  p_target uuid,
  p_email text
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := auth.uid();
  v_action text := pg_catalog.lower(pg_catalog.btrim(coalesce(p_action, '')));
  v_role text := pg_catalog.lower(pg_catalog.btrim(coalesce(p_role, '')));
  v_target uuid := p_target;
  v_existing_role text;
  v_existing_active boolean;
  v_super_count integer;
  v_audit_action text;
begin
  if v_actor is null or not private.joyheart_is_active_super_admin() then
    raise exception 'JOYHEART_SUPER_ADMIN_REQUIRED' using errcode = '42501';
  end if;

  if v_action = 'appoint' then
    if nullif(pg_catalog.btrim(coalesce(p_email, '')), '') is null then
      raise exception 'JOYHEART_STAFF_EMAIL_REQUIRED' using errcode = '22023';
    end if;
    select account.id
      into v_target
    from auth.users account
    where pg_catalog.lower(account.email) = pg_catalog.lower(pg_catalog.btrim(p_email));
    if v_target is null then
      raise exception 'JOYHEART_STAFF_ACCOUNT_NOT_FOUND' using errcode = 'P0002';
    end if;
  elsif v_target is null then
    raise exception 'JOYHEART_STAFF_TARGET_REQUIRED' using errcode = '22023';
  end if;

  if v_action in ('appoint', 'change', 'reactivate')
     and not private.joyheart_account_can_hold_staff(v_target) then
    raise exception 'JOYHEART_STAFF_ACCOUNT_INELIGIBLE' using errcode = '42501';
  end if;

  if v_action in ('appoint', 'change') and v_role not in ('moderator', 'admin', 'super_admin') then
    raise exception 'JOYHEART_INVALID_STAFF_ROLE' using errcode = '22023';
  end if;

  perform 1
  from public.staff_roles assignment
  where assignment.role = 'super_admin'
    and assignment.is_active is true
  for update;

  select assignment.role, assignment.is_active
    into v_existing_role, v_existing_active
  from public.staff_roles assignment
  where assignment.user_id = v_target
  for update;

  select count(*)
    into v_super_count
  from public.staff_roles assignment
  where assignment.role = 'super_admin'
    and assignment.is_active is true
    and private.joyheart_account_can_hold_staff(assignment.user_id);

  if v_existing_role = 'super_admin'
     and v_existing_active is true
     and private.joyheart_account_can_hold_staff(v_target)
     and v_super_count <= 1
     and (
       v_action in ('deactivate', 'remove')
       or (v_action in ('appoint', 'change') and v_role is distinct from 'super_admin')
     ) then
    raise exception 'JOYHEART_LAST_SUPER_ADMIN' using errcode = '42501';
  end if;

  if v_action in ('appoint', 'change')
     and v_existing_role is not distinct from v_role
     and v_existing_active is true then
    return;
  end if;

  if v_action in ('appoint', 'change') then
    if v_existing_role is null then
      insert into public.staff_roles (user_id, role, is_active, created_by)
      values (v_target, v_role, true, v_actor);
      v_audit_action := 'assign';
    else
      update public.staff_roles
      set role = v_role,
          is_active = true
      where user_id = v_target;
      v_audit_action := case when v_existing_active is true then 'change' else 'reactivate' end;
    end if;
  elsif v_action = 'deactivate' then
    if v_existing_role is null then
      raise exception 'JOYHEART_STAFF_NOT_FOUND' using errcode = 'P0002';
    end if;
    update public.staff_roles set is_active = false where user_id = v_target;
    v_role := v_existing_role;
    v_audit_action := 'deactivate';
  elsif v_action = 'reactivate' then
    if v_existing_role is null then
      raise exception 'JOYHEART_STAFF_NOT_FOUND' using errcode = 'P0002';
    end if;
    update public.staff_roles set is_active = true where user_id = v_target;
    v_role := v_existing_role;
    v_audit_action := 'reactivate';
  elsif v_action = 'remove' then
    if v_existing_role is null then
      raise exception 'JOYHEART_STAFF_NOT_FOUND' using errcode = 'P0002';
    end if;
    delete from public.staff_roles where user_id = v_target;
    v_role := null;
    v_audit_action := 'remove';
  else
    raise exception 'JOYHEART_INVALID_STAFF_ACTION' using errcode = '22023';
  end if;

  perform private.joyheart_record_staff_audit(
    v_actor,
    v_target,
    v_audit_action,
    v_existing_role,
    case when v_audit_action = 'remove' then null else v_role end,
    v_existing_active,
    case
      when v_audit_action = 'remove' then null
      when v_audit_action = 'deactivate' then false
      else true
    end
  );
end;
$$;
alter function private.joyheart_manage_staff(text, text, uuid, text) owner to postgres;
revoke all on function private.joyheart_manage_staff(text, text, uuid, text) from public, anon, authenticated;

create or replace function public.joyheart_manage_staff(
  p_action text,
  p_role text default null,
  p_target uuid default null,
  p_email text default null
)
returns void
language sql
security definer
set search_path = ''
as $$
  select private.joyheart_manage_staff(p_action, p_role, p_target, p_email);
$$;
alter function public.joyheart_manage_staff(text, text, uuid, text) owner to postgres;
revoke all on function public.joyheart_manage_staff(text, text, uuid, text) from public, anon;
grant execute on function public.joyheart_manage_staff(text, text, uuid, text) to authenticated;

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
  select assignment.user_id, account.email, assignment.role, assignment.is_active, assignment.created_at
  from public.staff_roles assignment
  join auth.users account on account.id = assignment.user_id
  order by assignment.created_at asc, account.email asc;
end;
$$;
alter function private.joyheart_list_staff_roles() owner to postgres;
revoke all on function private.joyheart_list_staff_roles() from public, anon, authenticated;

create or replace function public.joyheart_list_staff_roles()
returns table (
  user_id uuid,
  email text,
  role text,
  is_active boolean,
  appointed_at timestamptz
)
language sql
stable
security definer
set search_path = ''
as $$
  select directory.user_id, directory.email, directory.role, directory.is_active, directory.appointed_at
  from private.joyheart_list_staff_roles() directory;
$$;
alter function public.joyheart_list_staff_roles() owner to postgres;
revoke all on function public.joyheart_list_staff_roles() from public, anon;
grant execute on function public.joyheart_list_staff_roles() to authenticated;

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
    actor.email,
    target.email,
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

create or replace function public.joyheart_list_staff_role_audit()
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
language sql
stable
security definer
set search_path = ''
as $$
  select history.id, history.actor_email, history.target_email, history.action,
         history.previous_role, history.new_role, history.previous_active,
         history.new_active, history.created_at
  from private.joyheart_list_staff_role_audit() history;
$$;
alter function public.joyheart_list_staff_role_audit() owner to postgres;
revoke all on function public.joyheart_list_staff_role_audit() from public, anon;
grant execute on function public.joyheart_list_staff_role_audit() to authenticated;

-- Assign the operations address only after that account exists and its email is verified.
-- This trigger does not create the account.
create or replace function private.joyheart_assign_registered_admin()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if pg_catalog.lower(coalesce(new.email, '')) = 'joyheartapp@gmail.com'
     and new.email_confirmed_at is not null
     and new.deleted_at is null
     and (new.banned_until is null or new.banned_until <= pg_catalog.now())
     and (tg_op = 'INSERT' or old.email_confirmed_at is null)
     and not exists (
       select 1 from public.staff_roles assignment where assignment.user_id = new.id
     ) then
    insert into public.staff_roles (user_id, role, is_active)
    values (new.id, 'admin', true);
    perform private.joyheart_record_staff_audit(
      null, new.id, 'assign', null, 'admin', null, true
    );
  end if;
  return new;
end;
$$;
alter function private.joyheart_assign_registered_admin() owner to postgres;
revoke all on function private.joyheart_assign_registered_admin() from public, anon, authenticated;

drop trigger if exists joyheart_assign_registered_admin on auth.users;
create trigger joyheart_assign_registered_admin
  after insert or update of email_confirmed_at on auth.users
  for each row execute function private.joyheart_assign_registered_admin();

do $$
declare
  seed record;
  target_user uuid;
  existing_role text;
  existing_active boolean;
begin
  for seed in
    select *
    from (values
      ('jonathankenyanya4@gmail.com', 'super_admin'),
      ('jkenyanya97@gmail.com', 'admin'),
      ('joyheartapp@gmail.com', 'admin')
    ) as requested(email, role)
  loop
    select account.id
      into target_user
    from auth.users account
    where pg_catalog.lower(account.email) = seed.email
      and account.email_confirmed_at is not null
      and account.deleted_at is null
      and (account.banned_until is null or account.banned_until <= pg_catalog.now());
    if target_user is null then
      continue;
    end if;

    select assignment.role, assignment.is_active
      into existing_role, existing_active
    from public.staff_roles assignment
    where assignment.user_id = target_user;

    insert into public.staff_roles (user_id, role, is_active)
    values (target_user, seed.role, true)
    on conflict (user_id) do update
      set role = excluded.role,
          is_active = true;

    if existing_role is null then
      insert into public.staff_role_audit (actor_id, target_id, action, new_role, new_active)
      values (null, target_user, 'assign', seed.role, true);
    elsif existing_role is distinct from seed.role or existing_active is distinct from true then
      insert into public.staff_role_audit (
        actor_id, target_id, action, previous_role, new_role, previous_active, new_active
      )
      values (null, target_user, 'change', existing_role, seed.role, existing_active, true);
    end if;
  end loop;
end
$$;
