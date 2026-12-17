-- Staff-role security assertions. Run after the fixture and migration.
do $$
begin
  if (select role from public.staff_roles where user_id = '11111111-1111-4111-8111-111111111111') <> 'super_admin' then
    raise exception 'Verified Super Admin seed was not applied';
  end if;
  if (select role from public.staff_roles where user_id = '22222222-2222-4222-8222-222222222222') <> 'admin' then
    raise exception 'Verified Admin seed was not applied';
  end if;
  if exists (select 1 from public.staff_roles where user_id = '33333333-3333-4333-8333-333333333333') then
    raise exception 'Unverified operations account was assigned before email verification';
  end if;
  if (select count(*) from public.staff_role_audit) < 2 then
    raise exception 'Seed changes were not audited';
  end if;
end $$;

update auth.users
set email_confirmed_at = now()
where id = '33333333-3333-4333-8333-333333333333';

do $$
begin
  if (select role from public.staff_roles where user_id = '33333333-3333-4333-8333-333333333333') <> 'admin' then
    raise exception 'Verified operations account was not appointed admin';
  end if;
end $$;

select set_config('request.jwt.claim.sub', '11111111-1111-4111-8111-111111111111', false);
set role authenticated;

do $$
begin
  if public.joyheart_is_active_staff() is not true or public.joyheart_is_active_super_admin() is not true then
    raise exception 'Active Super Admin was not recognized for staff access';
  end if;
  perform public.joyheart_manage_staff('appoint', 'moderator', null, 'moderator@example.com');
end $$;
reset role;

do $$
begin
  if (select role from public.staff_roles where user_id = '44444444-4444-4444-8444-444444444444') <> 'moderator' then
    raise exception 'Super Admin could not appoint a moderator';
  end if;
  if not exists (
    select 1 from public.staff_role_audit
    where target_id = '44444444-4444-4444-8444-444444444444' and action = 'assign' and new_role = 'moderator'
  ) then
    raise exception 'Moderator appointment was not audited';
  end if;
end $$;

set role authenticated;
select set_config('request.jwt.claim.sub', '44444444-4444-4444-8444-444444444444', false);
do $$
begin
  if public.joyheart_is_active_staff() is not true then
    raise exception 'Active moderator cannot continue photo moderation';
  end if;
  if public.joyheart_is_active_super_admin() is true then
    raise exception 'Moderator was treated as a Super Admin';
  end if;
  if public.joyheart_current_staff_role() is distinct from 'moderator' then
    raise exception 'Moderator current role was not moderator';
  end if;
  begin
    perform public.joyheart_manage_staff('change', 'super_admin', '22222222-2222-4222-8222-222222222222', null);
    raise exception 'Moderator changed a staff role';
  exception when insufficient_privilege then
    if sqlerrm not like '%JOYHEART_SUPER_ADMIN_REQUIRED%' then raise; end if;
  end;
  begin
    perform * from public.joyheart_list_staff_roles();
    raise exception 'Moderator listed staff email addresses';
  exception when insufficient_privilege then
    if sqlerrm not like '%JOYHEART_SUPER_ADMIN_REQUIRED%' then raise; end if;
  end;
end $$;

select set_config('request.jwt.claim.sub', '22222222-2222-4222-8222-222222222222', false);
do $$
begin
  if public.joyheart_is_active_staff() is not true or public.joyheart_is_active_super_admin() is true then
    raise exception 'Admin staff check is wrong';
  end if;
  if public.joyheart_current_staff_role() is distinct from 'admin' then
    raise exception 'Admin current role was not admin';
  end if;
  begin
    perform public.joyheart_manage_staff('appoint', 'super_admin', null, 'member@example.com');
    raise exception 'Admin granted Super Admin';
  exception when insufficient_privilege then
    if sqlerrm not like '%JOYHEART_SUPER_ADMIN_REQUIRED%' then raise; end if;
  end;
  begin
    perform public.joyheart_manage_staff('change', 'moderator', '44444444-4444-4444-8444-444444444444', null);
    raise exception 'Admin changed a staff role';
  exception when insufficient_privilege then
    if sqlerrm not like '%JOYHEART_SUPER_ADMIN_REQUIRED%' then raise; end if;
  end;
  begin
    perform * from public.joyheart_list_staff_role_audit();
    raise exception 'Admin listed the staff audit history';
  exception when insufficient_privilege then
    if sqlerrm not like '%JOYHEART_SUPER_ADMIN_REQUIRED%' then raise; end if;
  end;
  begin
    update public.staff_roles set role = 'super_admin' where user_id = '22222222-2222-4222-8222-222222222222';
    raise exception 'Admin updated staff_roles directly';
  exception when insufficient_privilege then
    null;
  end;
end $$;
reset role;

do $$
begin
  if (select role from public.staff_roles where user_id = '66666666-6666-4666-8666-666666666666') is not null then
    raise exception 'Admin appointment changed the member role';
  end if;
  if (select role from public.staff_roles where user_id = '44444444-4444-4444-8444-444444444444') <> 'moderator' then
    raise exception 'Admin change altered the moderator role';
  end if;
end $$;

set role authenticated;
select set_config('request.jwt.claim.sub', '', false);
do $$
begin
  begin
    perform public.joyheart_manage_staff('remove', null, '44444444-4444-4444-8444-444444444444', null);
    raise exception 'Unauthenticated caller managed staff';
  exception when insufficient_privilege then
    if sqlerrm not like '%JOYHEART_SUPER_ADMIN_REQUIRED%' then raise; end if;
  end;
  begin
    perform * from public.joyheart_list_staff_roles();
    raise exception 'Unauthenticated caller listed staff';
  exception when insufficient_privilege then
    if sqlerrm not like '%JOYHEART_SUPER_ADMIN_REQUIRED%' then raise; end if;
  end;
end $$;

select set_config('request.jwt.claim.sub', '11111111-1111-4111-8111-111111111111', false);
do $$
begin
  begin
    perform public.joyheart_manage_staff('appoint', 'admin', null, 'unverified@example.com');
    raise exception 'Unverified account was appointed';
  exception when insufficient_privilege then
    if sqlerrm not like '%JOYHEART_STAFF_ACCOUNT_INELIGIBLE%' then raise; end if;
  end;
  begin
    perform public.joyheart_manage_staff('appoint', 'admin', null, 'deleted@example.com');
    raise exception 'Deleted account was appointed';
  exception when insufficient_privilege then
    if sqlerrm not like '%JOYHEART_STAFF_ACCOUNT_INELIGIBLE%' then raise; end if;
  end;
  begin
    perform public.joyheart_manage_staff('appoint', 'admin', null, 'banned@example.com');
    raise exception 'Banned account was appointed';
  exception when insufficient_privilege then
    if sqlerrm not like '%JOYHEART_STAFF_ACCOUNT_INELIGIBLE%' then raise; end if;
  end;
  begin
    perform public.joyheart_manage_staff('appoint', 'owner', null, 'member@example.com');
    raise exception 'Invalid role was accepted';
  exception when invalid_parameter_value then
    if sqlerrm not like '%JOYHEART_INVALID_STAFF_ROLE%' then raise; end if;
  end;
  perform public.joyheart_manage_staff(
    'appoint',
    'moderator',
    '77777777-7777-4777-8777-777777777777',
    'member@example.com'
  );
  begin
    perform public.joyheart_manage_staff('remove', null, '11111111-1111-4111-8111-111111111111', null);
    raise exception 'Last Super Admin was removed';
  exception when insufficient_privilege then
    if sqlerrm not like '%JOYHEART_LAST_SUPER_ADMIN%' then raise; end if;
  end;
  perform public.joyheart_manage_staff('appoint', 'super_admin', null, 'second.super@example.com');
  perform public.joyheart_manage_staff('remove', null, '11111111-1111-4111-8111-111111111111', null);
end $$;
reset role;

do $$
begin
  if (select role from public.staff_roles where user_id = '11111111-1111-4111-8111-111111111111') is not null then
    raise exception 'Super Admin removal did not delete the assignment after a second Super Admin existed';
  end if;
  if (select role from public.staff_roles where user_id = '55555555-5555-4555-8555-555555555555') <> 'super_admin' then
    raise exception 'Second Super Admin was not appointed';
  end if;
  if (select role from public.staff_roles where user_id = '66666666-6666-4666-8666-666666666666') <> 'moderator' then
    raise exception 'Appointment followed a browser-supplied user id instead of the verified email';
  end if;
  if exists (select 1 from public.staff_roles where user_id = '77777777-7777-4777-8777-777777777777') then
    raise exception 'Browser-supplied target was appointed instead of the email account';
  end if;
end $$;

set role authenticated;
select set_config('request.jwt.claim.sub', '55555555-5555-4555-8555-555555555555', false);
do $$
begin
  if public.joyheart_current_staff_role() is distinct from 'super_admin' then
    raise exception 'Super Admin current role was not super_admin';
  end if;
  begin
    perform public.joyheart_manage_staff('change', 'admin', '55555555-5555-4555-8555-555555555555', null);
    raise exception 'Last remaining Super Admin was demoted';
  exception when insufficient_privilege then
    if sqlerrm not like '%JOYHEART_LAST_SUPER_ADMIN%' then raise; end if;
  end;
  begin
    perform public.joyheart_manage_staff('deactivate', null, '55555555-5555-4555-8555-555555555555', null);
    raise exception 'Last remaining Super Admin was deactivated';
  exception when insufficient_privilege then
    if sqlerrm not like '%JOYHEART_LAST_SUPER_ADMIN%' then raise; end if;
  end;
end $$;

reset role;
do $$
begin
  begin
    update public.staff_role_audit set action = 'remove' where action = 'assign';
    raise exception 'Audit history was updated';
  exception when insufficient_privilege then
    if sqlerrm not like '%JOYHEART_STAFF_AUDIT_IMMUTABLE%' then raise; end if;
  end;
  begin
    delete from public.staff_role_audit;
    raise exception 'Audit history was deleted';
  exception when insufficient_privilege then
    if sqlerrm not like '%JOYHEART_STAFF_AUDIT_IMMUTABLE%' then raise; end if;
  end;
  begin
    truncate public.staff_role_audit;
    raise exception 'Audit history was truncated';
  exception when insufficient_privilege then
    if sqlerrm not like '%JOYHEART_STAFF_AUDIT_IMMUTABLE%' then raise; end if;
  end;
end $$;

update auth.users set banned_until = now() + interval '1 day' where id = '44444444-4444-4444-8444-444444444444';
select set_config('request.jwt.claim.sub', '44444444-4444-4444-8444-444444444444', false);
set role authenticated;
do $$
begin
  if public.joyheart_is_active_staff() is true or public.joyheart_current_staff_role() is not null then
    raise exception 'Banned staff remained authorized for photo moderation';
  end if;
end $$;

reset role;
update auth.users set banned_until = now() + interval '1 day' where id = '55555555-5555-4555-8555-555555555555';
select set_config('request.jwt.claim.sub', '55555555-5555-4555-8555-555555555555', false);
set role authenticated;
do $$
begin
  if public.joyheart_is_active_super_admin() is true or public.joyheart_is_active_staff() is true or public.joyheart_current_staff_role() is not null then
    raise exception 'Banned Super Admin remained authorized';
  end if;
  begin
    perform public.joyheart_manage_staff('appoint', 'admin', null, 'member@example.com');
    raise exception 'Banned Super Admin managed staff';
  exception when insufficient_privilege then
    if sqlerrm not like '%JOYHEART_SUPER_ADMIN_REQUIRED%' then raise; end if;
  end;
end $$;

reset role;
set role anon;
do $$
begin
  begin
    perform public.joyheart_manage_staff('appoint', 'admin', null, 'member@example.com');
    raise exception 'Anonymous role executed staff management';
  exception when insufficient_privilege then
    null;
  end;
  begin
    perform * from public.joyheart_list_staff_roles();
    raise exception 'Anonymous role listed staff';
  exception when insufficient_privilege then
    null;
  end;
end $$;
reset role;

update public.staff_roles set is_active = false where user_id = '22222222-2222-4222-8222-222222222222';
select set_config('request.jwt.claim.sub', '22222222-2222-4222-8222-222222222222', false);
set role authenticated;
do $$
begin
  if public.joyheart_current_staff_role() is not null then
    raise exception 'Inactive admin retained a staff role';
  end if;
end $$;

reset role;
delete from public.staff_roles where user_id = '66666666-6666-4666-8666-666666666666';
select set_config('request.jwt.claim.sub', '66666666-6666-4666-8666-666666666666', false);
set role authenticated;
do $$
begin
  if public.joyheart_current_staff_role() is not null then
    raise exception 'Removed staff retained a staff role';
  end if;
end $$;

reset role;
insert into public.staff_roles (user_id, role, is_active)
values ('77777777-7777-4777-8777-777777777777', 'admin', true)
on conflict (user_id) do update set role = excluded.role, is_active = true;
select set_config('request.jwt.claim.sub', '77777777-7777-4777-8777-777777777777', false);
set role authenticated;
do $$
begin
  if public.joyheart_current_staff_role() is not null then
    raise exception 'Unverified account retained staff access';
  end if;
end $$;

reset role;
select set_config('request.jwt.claim.sub', '', false);
set role authenticated;
do $$
begin
  if public.joyheart_current_staff_role() is not null then
    raise exception 'Unauthenticated caller received a staff role';
  end if;
end $$;

reset role;
set role anon;
do $$
begin
  begin
    perform public.joyheart_current_staff_role();
    raise exception 'Anonymous role read the current staff role';
  exception when insufficient_privilege then
    null;
  end;
end $$;
reset role;

do $$
begin
  raise notice 'STAFF_SECURITY_OK';
end $$;
