-- JoyHeart billing foundation. Provider-neutral schema only.
-- No client role can read or mutate billing internals directly. Server routes use
-- trusted server credentials after authentication and provider verification.
-- Do not apply this migration to production without separate approval.

create schema if not exists private;
revoke all on schema private from public, anon;
grant usage on schema private to postgres;

create table public.membership_plans (
  plan_key text primary key,
  display_name text not null,
  description text not null default '',
  is_active boolean not null default false,
  display_order smallint not null default 0,
  feature_catalogue jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default pg_catalog.now(),
  updated_at timestamptz not null default pg_catalog.now(),
  constraint membership_plans_key_check
    check (plan_key ~ '^[a-z][a-z0-9_]{1,31}$'),
  constraint membership_plans_name_check
    check (pg_catalog.char_length(pg_catalog.btrim(display_name)) between 2 and 60),
  constraint membership_plans_feature_catalogue_check
    check (pg_catalog.jsonb_typeof(feature_catalogue) = 'object')
);

create table public.membership_prices (
  id uuid primary key default gen_random_uuid(),
  plan_key text not null references public.membership_plans(plan_key) on delete restrict,
  market_code text not null,
  currency_code text not null,
  amount_minor bigint not null,
  billing_interval text not null,
  interval_count smallint not null default 1,
  is_active boolean not null default false,
  effective_from timestamptz,
  effective_until timestamptz,
  provider text,
  provider_price_reference text,
  created_at timestamptz not null default pg_catalog.now(),
  constraint membership_prices_market_check
    check (market_code ~ '^[A-Z]{2,8}$'),
  constraint membership_prices_currency_check
    check (currency_code ~ '^[A-Z]{3}$'),
  constraint membership_prices_amount_check
    check (amount_minor >= 0),
  constraint membership_prices_interval_check
    check (billing_interval in ('one_time', 'day', 'week', 'month', 'year')),
  constraint membership_prices_interval_count_check
    check (interval_count between 1 and 24),
  constraint membership_prices_effective_window_check
    check (effective_until is null or effective_from is null or effective_until > effective_from),
  constraint membership_prices_provider_check
    check (provider is null or provider in ('mpesa', 'card_processor', 'manual')),
  constraint membership_prices_provider_reference_check
    check (provider_price_reference is null or (provider is not null and pg_catalog.char_length(provider_price_reference) between 1 and 200)),
  constraint membership_prices_id_plan_unique unique (id, plan_key),
  constraint membership_prices_id_amount_currency_unique unique (id, amount_minor, currency_code)
);

create unique index membership_prices_provider_reference_unique
  on public.membership_prices(provider, provider_price_reference)
  where provider is not null and provider_price_reference is not null;
create index membership_prices_catalogue_idx
  on public.membership_prices(market_code, currency_code, plan_key, billing_interval)
  where is_active is true;

create table public.member_subscriptions (
  id uuid primary key default gen_random_uuid(),
  member_id uuid not null references auth.users(id) on delete restrict,
  plan_key text not null references public.membership_plans(plan_key) on delete restrict,
  price_id uuid,
  status text not null,
  provider text,
  provider_customer_reference text,
  provider_subscription_reference text,
  current_period_start timestamptz,
  current_period_end timestamptz,
  cancel_at_period_end boolean not null default false,
  cancelled_at timestamptz,
  created_at timestamptz not null default pg_catalog.now(),
  updated_at timestamptz not null default pg_catalog.now(),
  constraint member_subscriptions_status_check
    check (status in ('pending', 'trialing', 'active', 'past_due', 'paused', 'cancelled', 'expired', 'incomplete')),
  constraint member_subscriptions_provider_check
    check (provider is null or provider in ('mpesa', 'card_processor', 'manual')),
  constraint member_subscriptions_period_check
    check (current_period_end is null or current_period_start is null or current_period_end > current_period_start),
  constraint member_subscriptions_paid_provider_check
    check (status not in ('active', 'trialing') or plan_key = 'free' or (provider is not null and price_id is not null)),
  constraint member_subscriptions_price_plan_fk
    foreign key (price_id, plan_key)
    references public.membership_prices(id, plan_key) on delete restrict,
  constraint member_subscriptions_id_member_unique unique (id, member_id)
);
create unique index member_subscriptions_provider_reference_unique
  on public.member_subscriptions(provider, provider_subscription_reference)
  where provider is not null and provider_subscription_reference is not null;
create index member_subscriptions_member_status_idx
  on public.member_subscriptions(member_id, status, current_period_end);

create table public.payment_attempts (
  id uuid primary key default gen_random_uuid(),
  member_id uuid not null references auth.users(id) on delete restrict,
  price_id uuid not null,
  provider text not null,
  amount_minor bigint not null,
  currency_code text not null,
  status text not null default 'pending',
  idempotency_key uuid not null,
  merchant_reference text not null,
  provider_transaction_reference text,
  safe_failure_code text,
  created_at timestamptz not null default pg_catalog.now(),
  updated_at timestamptz not null default pg_catalog.now(),
  completed_at timestamptz,
  constraint payment_attempts_provider_check
    check (provider in ('mpesa', 'card_processor', 'manual')),
  constraint payment_attempts_amount_check check (amount_minor > 0),
  constraint payment_attempts_currency_check check (currency_code ~ '^[A-Z]{3}$'),
  constraint payment_attempts_status_check
    check (status in ('pending', 'processing', 'succeeded', 'failed', 'cancelled', 'refunded', 'reversed')),
  constraint payment_attempts_merchant_reference_check
    check (pg_catalog.char_length(merchant_reference) between 8 and 160),
  constraint payment_attempts_failure_code_check
    check (safe_failure_code is null or safe_failure_code ~ '^[A-Z0-9_]{1,64}$'),
  constraint payment_attempts_provider_reference_check
    check (provider_transaction_reference is null or pg_catalog.char_length(provider_transaction_reference) between 1 and 200),
  unique (provider, idempotency_key),
  unique (provider, merchant_reference),
  constraint payment_attempts_id_member_unique unique (id, member_id),
  constraint payment_attempts_price_snapshot_fk
    foreign key (price_id, amount_minor, currency_code)
    references public.membership_prices(id, amount_minor, currency_code) on delete restrict
);
create unique index payment_attempts_provider_transaction_unique
  on public.payment_attempts(provider, provider_transaction_reference)
  where provider_transaction_reference is not null;
create index payment_attempts_member_created_idx
  on public.payment_attempts(member_id, created_at desc);

-- Payment intent identity and price snapshot are immutable after creation.
-- Status changes follow a deliberately small state machine so a failed or
-- cancelled attempt cannot be silently reopened or rewritten as paid.
create or replace function private.enforce_payment_attempt_integrity()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
begin
  if new.member_id is distinct from old.member_id
     or new.price_id is distinct from old.price_id
     or new.provider is distinct from old.provider
     or new.amount_minor is distinct from old.amount_minor
     or new.currency_code is distinct from old.currency_code
     or new.idempotency_key is distinct from old.idempotency_key
     or new.merchant_reference is distinct from old.merchant_reference
     or (old.provider_transaction_reference is not null
         and new.provider_transaction_reference is distinct from old.provider_transaction_reference) then
    raise exception 'Payment attempt identity and price snapshot are immutable'
      using errcode = '23514';
  end if;

  if new.status is distinct from old.status and not (
    (old.status = 'pending' and new.status in ('processing', 'succeeded', 'failed', 'cancelled'))
    or (old.status = 'processing' and new.status in ('succeeded', 'failed', 'cancelled'))
    or (old.status = 'succeeded' and new.status in ('refunded', 'reversed'))
  ) then
    raise exception 'Invalid payment attempt status transition: % to %', old.status, new.status
      using errcode = '23514';
  end if;

  return new;
end
$$;

create trigger payment_attempts_integrity_before_update
before update on public.payment_attempts
for each row execute function private.enforce_payment_attempt_integrity();

create table public.payment_webhook_events (
  id uuid primary key default gen_random_uuid(),
  provider text not null,
  provider_event_reference text not null,
  payload_sha256 text not null,
  processing_status text not null default 'received',
  received_at timestamptz not null default pg_catalog.now(),
  processed_at timestamptz,
  safe_error_code text,
  constraint payment_webhook_provider_check
    check (provider in ('mpesa', 'card_processor', 'manual')),
  constraint payment_webhook_event_reference_check
    check (pg_catalog.char_length(provider_event_reference) between 1 and 200),
  constraint payment_webhook_digest_check
    check (payload_sha256 ~ '^[0-9a-f]{64}$'),
  constraint payment_webhook_status_check
    check (processing_status in ('received', 'processing', 'processed', 'ignored', 'failed')),
  constraint payment_webhook_error_check
    check (safe_error_code is null or safe_error_code ~ '^[A-Z0-9_]{1,64}$'),
  unique (provider, provider_event_reference)
);

-- Webhook identity and payload digest are immutable. Processing is idempotent:
-- received events may be claimed once; failed events may be retried; processed
-- and ignored events are terminal. Terminal outcomes require processed_at.
create or replace function private.enforce_payment_webhook_event_integrity()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
begin
  if new.provider is distinct from old.provider
     or new.provider_event_reference is distinct from old.provider_event_reference
     or new.payload_sha256 is distinct from old.payload_sha256 then
    raise exception 'Webhook event identity and payload digest are immutable'
      using errcode = '23514';
  end if;

  if new.processing_status is distinct from old.processing_status and not (
    (old.processing_status = 'received' and new.processing_status in ('processing', 'ignored', 'failed'))
    or (old.processing_status = 'processing' and new.processing_status in ('processed', 'ignored', 'failed'))
    or (old.processing_status = 'failed' and new.processing_status = 'processing')
  ) then
    raise exception 'Invalid webhook processing transition: % to %', old.processing_status, new.processing_status
      using errcode = '23514';
  end if;

  if new.processing_status in ('processed', 'ignored', 'failed')
     and new.processed_at is null then
    raise exception 'Terminal webhook outcomes require processed_at'
      using errcode = '23514';
  end if;

  if new.processing_status in ('received', 'processing')
     and new.processed_at is not null then
    raise exception 'Non-terminal webhook events cannot have processed_at'
      using errcode = '23514';
  end if;

  return new;
end
$$;

create trigger payment_webhook_events_integrity_before_update
before update on public.payment_webhook_events
for each row execute function private.enforce_payment_webhook_event_integrity();

create table public.member_entitlements (
  id uuid primary key default gen_random_uuid(),
  member_id uuid not null references auth.users(id) on delete restrict,
  entitlement_key text not null,
  source_type text not null,
  source_subscription_id uuid,
  source_payment_attempt_id uuid,
  starts_at timestamptz not null,
  ends_at timestamptz,
  revoked_at timestamptz,
  created_at timestamptz not null default pg_catalog.now(),
  constraint member_entitlements_key_check
    check (entitlement_key ~ '^[a-z][a-z0-9_.-]{1,63}$'),
  constraint member_entitlements_source_check
    check (source_type in ('subscription', 'one_time_purchase', 'admin_grant', 'promotion', 'free_plan')),
  constraint member_entitlements_source_reference_check
    check (
      (source_type = 'subscription' and source_subscription_id is not null and source_payment_attempt_id is null)
      or (source_type = 'one_time_purchase' and source_payment_attempt_id is not null and source_subscription_id is null)
      or (source_type in ('admin_grant', 'promotion', 'free_plan') and source_subscription_id is null and source_payment_attempt_id is null)
    ),
  constraint member_entitlements_window_check check (ends_at is null or ends_at > starts_at),
  constraint member_entitlements_subscription_member_fk
    foreign key (source_subscription_id, member_id)
    references public.member_subscriptions(id, member_id) on delete restrict,
  constraint member_entitlements_payment_member_fk
    foreign key (source_payment_attempt_id, member_id)
    references public.payment_attempts(id, member_id) on delete restrict
);
-- One source event can grant a given entitlement only once. These
-- constraints make retries harmless even if application-level idempotency
-- is accidentally bypassed. Revoked grants remain in history and cannot be
-- duplicated by replaying the original source.
create unique index member_entitlements_subscription_source_unique
  on public.member_entitlements(source_subscription_id, entitlement_key)
  where source_type = 'subscription' and source_subscription_id is not null;
create unique index member_entitlements_payment_source_unique
  on public.member_entitlements(source_payment_attempt_id, entitlement_key)
  where source_type = 'one_time_purchase' and source_payment_attempt_id is not null;

create index member_entitlements_member_key_window_idx
  on public.member_entitlements(member_id, entitlement_key, starts_at, ends_at)
  where revoked_at is null;

-- A source record can grant a given entitlement only once. This is the
-- database-level idempotency boundary even if an application retry races.
create unique index member_entitlements_subscription_source_unique
  on public.member_entitlements(source_subscription_id, entitlement_key)
  where source_subscription_id is not null;

create unique index member_entitlements_payment_source_unique
  on public.member_entitlements(source_payment_attempt_id, entitlement_key)
  where source_payment_attempt_id is not null;

-- One-time purchase entitlements fail closed unless the linked payment attempt
-- has already reached the trusted succeeded state.
create or replace function private.enforce_paid_entitlement_source()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $
declare
  payment_status text;
begin
  if new.source_type = 'one_time_purchase' then
    select status into payment_status
    from public.payment_attempts
    where id = new.source_payment_attempt_id
      and member_id = new.member_id;

    if payment_status is distinct from 'succeeded' then
      raise exception 'One-time purchase entitlement requires a succeeded payment'
        using errcode = '23514';
    end if;
  end if;

  return new;
end
$;

create trigger member_entitlements_paid_source_before_insert
before insert or update of source_type, source_payment_attempt_id, member_id
on public.member_entitlements
for each row execute function private.enforce_paid_entitlement_source();

create table public.billing_audit_events (
  id bigint generated always as identity primary key,
  actor_id uuid references auth.users(id) on delete set null,
  member_id uuid references auth.users(id) on delete set null,
  event_type text not null,
  subject_type text not null,
  subject_id text,
  reason text,
  safe_metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default pg_catalog.now(),
  constraint billing_audit_event_type_check
    check (event_type ~ '^[a-z][a-z0-9_.-]{1,79}$'),
  constraint billing_audit_subject_type_check
    check (subject_type in ('plan', 'price', 'subscription', 'payment', 'entitlement', 'webhook', 'reconciliation')),
  constraint billing_audit_metadata_check
    check (pg_catalog.jsonb_typeof(safe_metadata) = 'object'),
  constraint billing_audit_reason_check
    check (reason is null or pg_catalog.char_length(reason) <= 500)
);

-- Exposed-schema tables are locked down. Browser roles cannot read or mutate
-- billing internals; member-facing safe summaries will be added through a
-- separately reviewed server endpoint after the provider and access model exist.
do $$
declare
  table_name text;
begin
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
    execute pg_catalog.format('alter table public.%I enable row level security', table_name);
    execute pg_catalog.format('alter table public.%I force row level security', table_name);
    execute pg_catalog.format('revoke all on table public.%I from public, anon, authenticated', table_name);
    execute pg_catalog.format('grant select, insert, update, delete on table public.%I to service_role', table_name);
  end loop;
end
$$;

-- Audit events are append-only: even the server role cannot rewrite history.
revoke update, delete on table public.billing_audit_events from service_role;

revoke all on sequence public.billing_audit_events_id_seq from public, anon, authenticated;
grant usage, select on sequence public.billing_audit_events_id_seq to service_role;

-- Only the Free plan is active initially. Paid plans remain inactive until
-- prices, provider onboarding, checkout and verified webhook handling are ready.
insert into public.membership_plans
  (plan_key, display_name, description, is_active, display_order, feature_catalogue)
values
  ('free', 'Free', 'Core JoyHeart connection and safety features.', true, 0, '{}'::jsonb),
  ('premium', 'Premium', 'Enhanced discovery and member experience.', false, 1, '{}'::jsonb),
  ('elite', 'Elite', 'Expanded premium experience and priority features.', false, 2, '{}'::jsonb)
on conflict (plan_key) do nothing;
