-- Security and catalogue assertions for the provider-neutral revenue schema.
\set ON_ERROR_STOP on

do $$
declare
  table_name text;
begin
  if not exists (select 1 from pg_catalog.pg_roles where rolname = 'service_role' and rolbypassrls) then
    raise exception 'service_role must retain BYPASSRLS for server-only billing access';
  end if;

  foreach table_name in array array[
    'membership_plans',
    'membership_prices',
    'member_subscriptions',
    'payment_attempts',
    'payment_webhook_events',
    'member_entitlements',
    'billing_audit_events'
  ]
  loop
    if not exists (
      select 1 from pg_catalog.pg_class c
      join pg_catalog.pg_namespace n on n.oid = c.relnamespace
      where n.nspname = 'public' and c.relname = table_name
        and c.relrowsecurity is true and c.relforcerowsecurity is true
    ) then
      raise exception 'RLS not enabled and forced for %', table_name;
    end if;

    if not pg_catalog.has_table_privilege('service_role', 'public.' || table_name, 'SELECT')
       or not pg_catalog.has_table_privilege('service_role', 'public.' || table_name, 'INSERT')
       or not pg_catalog.has_table_privilege('service_role', 'public.' || table_name, 'UPDATE')
       or not pg_catalog.has_table_privilege('service_role', 'public.' || table_name, 'DELETE') then
      raise exception 'service_role is missing explicit server access on %', table_name;
    end if;

    if pg_catalog.has_table_privilege('anon', 'public.' || table_name, 'SELECT')
       or pg_catalog.has_table_privilege('authenticated', 'public.' || table_name, 'SELECT')
       or pg_catalog.has_table_privilege('anon', 'public.' || table_name, 'INSERT')
       or pg_catalog.has_table_privilege('authenticated', 'public.' || table_name, 'INSERT')
       or pg_catalog.has_table_privilege('anon', 'public.' || table_name, 'UPDATE')
       or pg_catalog.has_table_privilege('authenticated', 'public.' || table_name, 'UPDATE')
       or pg_catalog.has_table_privilege('anon', 'public.' || table_name, 'DELETE')
       or pg_catalog.has_table_privilege('authenticated', 'public.' || table_name, 'DELETE') then
      raise exception 'Browser role has direct billing-table privilege on %', table_name;
    end if;
  end loop;

  if (select count(*) from public.membership_plans) <> 3 then
    raise exception 'Expected exactly three initial membership plans';
  end if;
  if not (select is_active from public.membership_plans where plan_key = 'free') then
    raise exception 'Free plan must be active';
  end if;
  if exists (select 1 from public.membership_plans where plan_key in ('premium', 'elite') and is_active) then
    raise exception 'Paid plans must remain inactive until payment verification is ready';
  end if;

  if exists (
    select 1 from pg_catalog.pg_policies
    where schemaname = 'public'
      and tablename in (
        'membership_plans', 'membership_prices', 'member_subscriptions',
        'payment_attempts', 'payment_webhook_events', 'member_entitlements',
        'billing_audit_events'
      )
  ) then
    raise exception 'Unexpected direct browser-facing policy on billing tables';
  end if;
end
$$;

-- A browser-role insert must be denied even if a member can authenticate.
set role authenticated;
do $$
begin
  begin
    insert into public.membership_plans(plan_key, display_name)
    values ('client_forged', 'Client Forged');
    raise exception 'Authenticated role unexpectedly inserted a billing plan';
  exception
    when insufficient_privilege then null;
  end;
end
$$;
reset role;

-- Database constraints reject malformed catalogue and payment states.
do $$
begin
  begin
    insert into public.membership_plans(plan_key, display_name)
    values ('INVALID KEY', 'Invalid');
    raise exception 'Malformed plan key unexpectedly accepted';
  exception
    when check_violation then null;
  end;

  begin
    insert into public.membership_prices(
      plan_key, market_code, currency_code, amount_minor, billing_interval
    ) values ('premium', 'KE', 'KES', -1, 'month');
    raise exception 'Negative price unexpectedly accepted';
  exception
    when check_violation then null;
  end;
end
$$;

select 'JOYHEART_REVENUE_FOUNDATION_SECURITY_OK' as result;
