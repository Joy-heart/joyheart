# JoyHeart Revenue Foundation — Phase 1

**Status:** Provider-neutral database foundation implemented; PostgreSQL 17 migration and security CI passed; not approved for production  
**Branch:** `feat/revenue-foundation-phase-1`  
**Base:** `main`  
**Scope:** Subscription catalogue, payment records, server-authoritative entitlements, billing lifecycle, and operational controls.

## Validation record

- GitHub Actions workflow: `JoyHeart revenue foundation migration validation`.
- Run ID: `53196243042`.
- PostgreSQL 17 disposable database setup: passed.
- Revenue foundation migration application: passed.
- Billing schema and access-control security checks: passed.
- This validates the migration and test assertions in CI only. It is not a production migration, provider integration, or deployment approval.

## 1. Audit findings (2027-01-01)

- The production Supabase project is `JoyHeart` (`quiyoobztyzebocqttoa`), active and healthy.
- The current public schema contains member, matching, messaging, moderation, notification, and calling tables, but no subscription, payment, billing, invoice, or entitlement tables.
- `app/membership` and `app/premium` are public route shells rendered through `PublicPage`. Their metadata describes subscription details as unconfirmed / paid plans as not yet available.
- The repository's `package.json` does not currently include a payment-provider SDK.
- No production migration, secret, payment account, or deployment is included in this architecture baseline.

## 2. Product decisions proposed for Phase 1

| Plan key | Display name | Weekly (Kenya) | Monthly (Kenya) | 3 months (Kenya) | Review status |
| --- | --- | ---: | ---: | ---: | --- |
| `free` | Free | KSh 0 | KSh 0 | KSh 0 | No payment |
| `premium` | Premium | KSh 199 | KSh 599 | KSh 1,499 | Proposed launch price |
| `elite` | Elite | KSh 400 | KSh 999 | KSh 2,499 | Proposed launch price |

**Pricing decision for review:** The recommended affordable Kenya launch price matrix above is accepted as the current product proposal. It is not yet a published offer, active database price, checkout amount, or permission to charge members. Weekly, monthly, and three-month options must be represented as separate price records if later approved for launch. The migration intentionally seeds no price rows and keeps Premium and Elite inactive. International prices must be country/currency-specific and separately approved before display.

Principles:
- Free remains a useful product, not a crippled trial.
- Essential safety, privacy, blocking, reporting, consent, and account controls are never paywalled.
- No ads at initial launch is the recommended default. Do not add an advertising SDK or ad placements in Phase 1.
- No guaranteed matches, relationship outcomes, or misleading scarcity.
- Premium and Elite features are enforced by trusted server-side entitlement checks, not by hiding UI alone.
- Membership changes must not disrupt existing matches, conversations, messages, calls, or profiles.

## 3. Proposed domain model

Names are design proposals; inspect existing schema and migration history again before implementation.

- **`membership_plans`:** Stable plan key, public name, description, active flag, display order, and versioned feature catalogue. Avoid mutable price values on the plan row.
- **`membership_prices`:** Plan key, country/market, ISO currency, amount in minor units, billing interval, effective dates, active flag, and provider price reference where applicable. Store money as integer minor units; never use floating-point arithmetic.
- **`member_subscriptions`:** Member ID, plan key, price ID, lifecycle status, provider/customer/subscription references, current period start/end, cancel-at-period-end, cancellation timestamp, and timestamps. Only trusted server code may change paid subscription state.
- **`payment_attempts`:** Member ID, provider, provider transaction/reference IDs, amount in minor units, currency, purpose, status, safe failure code, idempotency key, and timestamps. Never store card numbers, CVV, M-Pesa PINs, or provider secrets.
- **`payment_webhook_events`:** Provider, provider event ID, received timestamp, processing state, payload digest / minimal validated metadata, and processed timestamp. Enforce a unique provider + event ID constraint for replay protection.
- **`member_entitlements`:** Member ID, entitlement key, source subscription/purchase, effective start/end, and revocation state. Entitlements are derived and reconciled from verified server-side billing state. Clients cannot grant themselves entitlements.
- **`billing_audit_events`:** Append-only record of privileged plan, subscription, refund, reconciliation, and support actions, with actor, reason, timestamp, and safe metadata.

## 4. Payment and entitlement trust boundary

1. An authenticated member selects an active price from the server catalogue.
2. Server creates a pending payment attempt with an unpredictable idempotency key.
3. Server initiates checkout with the configured provider using server-held credentials.
4. Provider callback/webhook is verified using the provider's documented signature or authentication mechanism.
5. The event is recorded idempotently; duplicate or out-of-order events cannot create duplicate grants.
6. Server verifies the transaction with the provider when required. A browser redirect or client success message is never proof of payment.
7. A trusted server operation updates subscription state and reconciles entitlements in one transaction.
8. The client reads only its own safe subscription summary and entitlements.
9. Renewal, expiry, cancellation, refund, chargeback, and provider reversal events update entitlements through the same authoritative lifecycle.

A payment is not successful merely because a checkout URL was opened or a client returned to a success page.

## 5. Security requirements

- Enable and force RLS on every exposed billing table.
- Revoke direct client INSERT / UPDATE / DELETE on payment, subscription, webhook, and entitlement records.
- Member-facing SELECT access must be limited to the authenticated member's own safe records; provider identifiers and internal risk metadata should not be exposed unnecessarily.
- Provider secrets remain in Cloudflare encrypted secrets / server runtime only. Never use `NEXT_PUBLIC_` for secrets.
- Webhook endpoints must validate provider authenticity, payload shape, amount, currency, merchant reference, and expected transaction state.
- Enforce idempotency at both webhook-event and payment-attempt levels.
- Use explicit status transitions; reject invalid transitions and stale callbacks.
- Keep refund and support actions role-gated, audited, and separated from ordinary staff permissions.
- Never make subscription state depend on client metadata, editable user metadata, or a browser-provided plan name.
- Add rate limits and abuse controls to checkout initiation and promotional flows.
- Run Supabase security advisors and database-level negative tests before any production release.

## 6. Server-side entitlement policy (implemented on feature branch)

- `app/lib/billing/entitlements.ts` provides a pure server-side policy function. It accepts records supplied by a trusted repository; it does not read client-submitted billing state or connect to the database.
- Subscription-backed grants are accepted only when the subscription belongs to the same member, is `active` or `trialing`, and has a valid current period that has not ended.
- Cancel-at-period-end does not revoke access early; the current paid period remains valid until its end.
- Revoked, not-yet-started, expired, malformed, cross-member, and invalid subscription-backed grants fail closed.
- Non-subscription sources (promotion, admin grant, free plan, one-time purchase) are evaluated only against their own entitlement window and revocation state.
- Duplicate entitlement keys are deduplicated.
- Unit tests cover active access, cancellation timing, invalid states, member isolation, time windows, revocation, and malformed keys.
- This is the policy layer only. A trusted authenticated server repository/API, payment verification, and member-facing subscription summary remain future work. No service-role key or production database access was introduced.

## 7. Provider decision gate

The architecture is provider-neutral. Before implementing a live payment adapter, confirm:
- Kenyan mobile money provider and merchant onboarding (M-Pesa / Daraja or an approved aggregator).
- Card processor and supported settlement countries.
- Recurring billing support versus manual renewal for each payment method.
- Refund, reversal, dispute, and webhook capabilities.
- Settlement currency, fees, payout timing, and compliance requirements.

Do not assume M-Pesa supports card-style recurring billing. If a payment method cannot safely support automatic renewals, use a clear manual-renewal flow rather than simulating recurring billing.

## 8. Implementation sequence

1. Pricing proposal documented for review; final publication and provider decisions remain gated.
2. Implement migration(s) and database-level security tests on an isolated database / CI only.
3. Implement server-side billing domain functions and provider adapter behind disabled feature flags.
4. Implement webhook verification, idempotency, reconciliation, and expiry handling.
5. Implement safe member subscription summary and pricing pages.
6. Implement feature entitlement checks in server routes / RPCs for each paid capability.
7. Add staff billing operations with least privilege and audit trails.
8. Complete test-provider end-to-end tests, failure/replay tests, and security review.
9. Request explicit production approval before any production migration, secret configuration, payment activation, merge, or deployment.

## 9. Acceptance criteria

- A member cannot self-upgrade by editing a request, profile, or browser state.
- Duplicate, delayed, forged, and out-of-order webhook events cannot double-charge or grant incorrect access.
- A payment is reconciled against provider-confirmed amount, currency, merchant, and transaction status.
- Cancellation and expiry remove paid entitlements at the correct effective time without deleting member data.
- Refunds and reversals are reflected in an auditable, deterministic way.
- Free members retain all essential safety and core connection features.
- Existing matching and communication journeys continue to work when billing is unavailable.
- No provider secret or sensitive payment instrument data is exposed to clients or logs.
- Production remains unchanged until the user explicitly approves the release.

## 10. Open decisions required before live payment implementation

1. Confirm payment provider(s) and merchant account readiness.
2. Confirm the proposed Premium and Elite price matrix, including weekly, monthly, and three-month amounts, before any price rows or public offers are created.
3. Confirm the first launch markets and currencies.
4. Confirm monthly renewal is automatic where supported, with manual renewal where it is not.


## 11. Current implementation boundary — pricing review only

- The accepted proposal is Premium: KSh 199 weekly, KSh 599 monthly, KSh 1,499 per three months; Elite: KSh 400 weekly, KSh 999 monthly, KSh 2,499 per three months.
- Free remains KSh 0.
- No price rows are seeded in the migration. Premium and Elite remain inactive.
- No checkout endpoint, payment initiation, provider adapter, webhook activation, auto-renewal, charge, production migration, or deployment is authorised by this pricing decision.
- Any future live pricing or payment release requires a separate review and explicit approval.
