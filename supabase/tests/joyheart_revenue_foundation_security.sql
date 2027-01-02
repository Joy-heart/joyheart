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
       or (table_name <> 'billing_audit_events' and (
         not pg_catalog.has_table_privilege('service_role', 'public.' || table_name, 'UPDATE')
         or not pg_catalog.has_table_privilege('service_role', 'public.' || table_name, 'DELETE')
       )) then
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

  if pg_catalog.has_table_privilege('service_role', 'public.billing_audit_events', 'UPDATE')
     or pg_catalog.has_table_privilege('service_role', 'public.billing_audit_events', 'DELETE') then
    raise exception 'Billing audit events must be append-only for service_role';
  end if;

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


-- Entitlement source records must belong to the same member as the grant.
insert into auth.users(id, email) values
  ('11111111-1111-4111-8111-111111111111', 'billing-a@example.invalid'),
  ('22222222-2222-4222-8222-222222222222', 'billing-b@example.invalid');
insert into public.membership_prices(
  plan_key, market_code, currency_code, amount_minor, billing_interval, is_active
) values ('premium', 'KE', 'KES', 19900, 'week', false);
insert into public.member_subscriptions(
  id, member_id, plan_key, status, current_period_start, current_period_end
) values (
  'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
  '11111111-1111-4111-8111-111111111111',
  'free', 'active', pg_catalog.now(), pg_catalog.now() + interval '7 days'
);
insert into public.payment_attempts(
  id, member_id, price_id, provider, amount_minor, currency_code,
  idempotency_key, merchant_reference
) values (
  'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
  '11111111-1111-4111-8111-111111111111',
  (select id from public.membership_prices where plan_key = 'premium' limit 1),
  'mpesa', 19900, 'KES',
  'cccccccc-cccc-4ccc-8ccc-cccccccccccc', 'joyheart-security-fixture-01'
);

-- A succeeded payment is used for the cross-member FK test so the paid-source
-- guard passes first and the composite member-ownership FK is what rejects it.
insert into public.payment_attempts(
  id, member_id, price_id, provider, amount_minor, currency_code, status,
  idempotency_key, merchant_reference, completed_at
) values (
  '12121212-1212-4121-8121-121212121212',
  '11111111-1111-4111-8111-111111111111',
  (select id from public.membership_prices where plan_key = 'premium' limit 1),
  'mpesa', 19900, 'KES', 'succeeded',
  '13131313-1313-4131-8131-131313131313',
  'joyheart-security-fixture-cross-member-02', pg_catalog.now()
);

do $$
begin
  begin
    insert into public.member_entitlements(
      member_id, entitlement_key, source_type, source_subscription_id, starts_at
    ) values (
      '22222222-2222-4222-8222-222222222222', 'premium.discovery', 'subscription',
      'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', pg_catalog.now()
    );
    raise exception 'Cross-member subscription entitlement unexpectedly accepted';
  exception when foreign_key_violation then null;
  end;

  begin
    insert into public.member_entitlements(
      member_id, entitlement_key, source_type, source_payment_attempt_id, starts_at
    ) values (
      '22222222-2222-4222-8222-222222222222', 'premium.discovery', 'one_time_purchase',
      '12121212-1212-4121-8121-121212121212', pg_catalog.now()
    );
    raise exception 'Cross-member payment entitlement unexpectedly accepted';
  exception when foreign_key_violation then null;
  end;
end
$$;

-- Payment intent snapshots cannot be rewritten and terminal states cannot reopen.
update public.payment_attempts
set status = 'processing',
    provider_transaction_reference = 'mpesa-transaction-fixture-01'
where id = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';

do $$
begin
  begin
    update public.payment_attempts
    set provider_transaction_reference = 'mpesa-transaction-fixture-02'
    where id = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
    raise exception 'Provider transaction reference unexpectedly changed after assignment';
  exception when check_violation then null;
  end;

  begin
    update public.payment_attempts
    set provider_transaction_reference = null
    where id = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
    raise exception 'Provider transaction reference unexpectedly cleared after assignment';
  exception when check_violation then null;
  end;

  begin
    update public.payment_attempts
    set amount_minor = 20000
    where id = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
    raise exception 'Payment attempt amount unexpectedly changed after creation';
  exception when check_violation then null;
  end;

  update public.payment_attempts
  set status = 'failed'
  where id = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';

  begin
    update public.payment_attempts
    set status = 'processing'
    where id = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
    raise exception 'Terminal failed payment attempt unexpectedly reopened';
  exception when check_violation then null;
  end;
end
$$;

-- Subscription price references must match the subscription plan.
do $$
declare
  premium_price_id uuid;
begin
  select id into premium_price_id
  from public.membership_prices
  where plan_key = 'premium'
  limit 1;

  begin
    insert into public.member_subscriptions(
      member_id, plan_key, price_id, status
    ) values (
      '22222222-2222-4222-8222-222222222222',
      'free', premium_price_id, 'active'
    );
    raise exception 'Subscription accepted a price from a different plan';
  exception when foreign_key_violation then null;
  end;

  begin
    insert into public.member_subscriptions(
      member_id, plan_key, status, provider
    ) values (
      '22222222-2222-4222-8222-222222222222',
      'premium', 'active', 'mpesa'
    );
    raise exception 'Paid active subscription accepted without a price';
  exception when check_violation then null;
  end;
end
$$;

-- Payment attempts must preserve the selected catalogue amount and currency.
do $$
declare
  premium_price_id uuid;
begin
  select id into premium_price_id
  from public.membership_prices
  where plan_key = 'premium'
  limit 1;

  begin
    insert into public.payment_attempts(
      member_id, price_id, provider, amount_minor, currency_code,
      idempotency_key, merchant_reference
    ) values (
      '22222222-2222-4222-8222-222222222222',
      premium_price_id, 'mpesa', 20000, 'KES',
      'dddddddd-dddd-4ddd-8ddd-dddddddddddd', 'joyheart-security-fixture-02'
    );
    raise exception 'Payment attempt accepted an amount different from its price';
  exception when foreign_key_violation then null;
  end;

  begin
    insert into public.payment_attempts(
      member_id, price_id, provider, amount_minor, currency_code,
      idempotency_key, merchant_reference
    ) values (
      '22222222-2222-4222-8222-222222222222',
      premium_price_id, 'mpesa', 19900, 'USD',
      'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee', 'joyheart-security-fixture-03'
    );
    raise exception 'Payment attempt accepted a currency different from its price';
  exception when foreign_key_violation then null;
  end;
end
$$;

-- Webhook events are deduplicated and follow a guarded processing lifecycle.
insert into public.payment_webhook_events(
  provider, provider_event_reference, payload_sha256
) values (
  'mpesa', 'joyheart-webhook-fixture-processed-01',
  'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'
);

do $$
declare
  event_id uuid;
begin
  select id into event_id
  from public.payment_webhook_events
  where provider = 'mpesa'
    and provider_event_reference = 'joyheart-webhook-fixture-processed-01';

  begin
    insert into public.payment_webhook_events(
      provider, provider_event_reference, payload_sha256
    ) values (
      'mpesa', 'joyheart-webhook-fixture-processed-01',
      'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb'
    );
    raise exception 'Duplicate provider webhook event unexpectedly accepted';
  exception when unique_violation then null;
  end;

  update public.payment_webhook_events
  set processing_status = 'processing'
  where id = event_id;

  update public.payment_webhook_events
  set processing_status = 'processed',
      processed_at = pg_catalog.now()
  where id = event_id;

  begin
    update public.payment_webhook_events
    set payload_sha256 = 'cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc'
    where id = event_id;
    raise exception 'Webhook payload digest unexpectedly changed';
  exception when check_violation then null;
  end;

  begin
    update public.payment_webhook_events
    set processing_status = 'processing',
        processed_at = null
    where id = event_id;
    raise exception 'Processed webhook unexpectedly reopened';
  exception when check_violation then null;
  end;
end
$$;

insert into public.payment_webhook_events(
  provider, provider_event_reference, payload_sha256
) values (
  'mpesa', 'joyheart-webhook-fixture-retry-01',
  'dddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddd'
);

do $$
declare
  event_id uuid;
begin
  select id into event_id
  from public.payment_webhook_events
  where provider = 'mpesa'
    and provider_event_reference = 'joyheart-webhook-fixture-retry-01';

  update public.payment_webhook_events
  set processing_status = 'failed',
      processed_at = pg_catalog.now(),
      safe_error_code = 'TEMPORARY_FAILURE'
  where id = event_id;

  update public.payment_webhook_events
  set processing_status = 'processing',
      processed_at = null,
      safe_error_code = null
  where id = event_id;
end
$$;

-- A payment entitlement requires succeeded payment state and is unique
-- per payment source + entitlement key, preventing duplicate webhook grants.
insert into public.payment_attempts(
  id, member_id, price_id, provider, amount_minor, currency_code,
  idempotency_key, merchant_reference
) values (
  'ffffffff-ffff-4fff-8fff-ffffffffffff',
  '11111111-1111-4111-8111-111111111111',
  (select id from public.membership_prices where plan_key = 'premium' limit 1),
  'mpesa', 19900, 'KES',
  '12121212-1212-4121-8121-121212121212', 'joyheart-security-fixture-04'
);

do $$
begin
  begin
    insert into public.member_entitlements(
      member_id, entitlement_key, source_type, source_payment_attempt_id, starts_at
    ) values (
      '11111111-1111-4111-8111-111111111111', 'premium.discovery',
      'one_time_purchase', 'ffffffff-ffff-4fff-8fff-ffffffffffff', pg_catalog.now()
    );
    raise exception 'Pending payment unexpectedly granted a purchase entitlement';
  exception when check_violation then null;
  end;
end
$$;

update public.payment_attempts
set status = 'succeeded',
    completed_at = pg_catalog.now()
where id = 'ffffffff-ffff-4fff-8fff-ffffffffffff';

insert into public.member_entitlements(
  member_id, entitlement_key, source_type, source_payment_attempt_id, starts_at
) values (
  '11111111-1111-4111-8111-111111111111', 'premium.discovery',
  'one_time_purchase', 'ffffffff-ffff-4fff-8fff-ffffffffffff', pg_catalog.now()
);

do $$
begin
  begin
    insert into public.member_entitlements(
      member_id, entitlement_key, source_type, source_payment_attempt_id, starts_at
    ) values (
      '11111111-1111-4111-8111-111111111111', 'premium.discovery',
      'one_time_purchase', 'ffffffff-ffff-4fff-8fff-ffffffffffff', pg_catalog.now()
    );
    raise exception 'Duplicate payment entitlement unexpectedly accepted';
  exception when unique_violation then null;
  end;
end
$$;

-- Use a succeeded payment fixture so the trusted paid-entitlement guard
-- permits the first grant; replay must then fail only on source idempotency.
insert into public.payment_attempts(
  id, member_id, price_id, provider, amount_minor, currency_code,
  status, idempotency_key, merchant_reference
) values (
  'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee',
  '11111111-1111-4111-8111-111111111111',
  (select id from public.membership_prices where plan_key = 'premium' limit 1),
  'mpesa', 19900, 'KES', 'succeeded',
  'ffffffff-ffff-4fff-8fff-ffffffffffff',
  'joyheart-security-fixture-paid-04'
);

-- Replaying the same source cannot create duplicate entitlement grants.
do $$
begin
  insert into public.member_entitlements(
    member_id, entitlement_key, source_type, source_subscription_id, starts_at
  ) values (
    '11111111-1111-4111-8111-111111111111',
    'premium.discovery', 'subscription',
    'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', pg_catalog.now()
  );

  begin
    insert into public.member_entitlements(
      member_id, entitlement_key, source_type, source_subscription_id, starts_at
    ) values (
      '11111111-1111-4111-8111-111111111111',
      'premium.discovery', 'subscription',
      'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', pg_catalog.now()
    );
    raise exception 'Duplicate subscription entitlement grant unexpectedly accepted';
  exception when unique_violation then null;
  end;

  insert into public.member_entitlements(
    member_id, entitlement_key, source_type, source_payment_attempt_id, starts_at
  ) values (
    '11111111-1111-4111-8111-111111111111',
    'premium.one_time', 'one_time_purchase',
    'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee', pg_catalog.now()
  );

  begin
    insert into public.member_entitlements(
      member_id, entitlement_key, source_type, source_payment_attempt_id, starts_at
    ) values (
      '11111111-1111-4111-8111-111111111111',
      'premium.one_time', 'one_time_purchase',
      'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee', pg_catalog.now()
    );
    raise exception 'Duplicate one-time payment entitlement unexpectedly accepted';
  exception when unique_violation then null;
  end;
end
$$;

select 'JOYHEART_REVENUE_FOUNDATION_SECURITY_OK' as result;
