/**
 * Pure billing entitlement policy.
 *
 * This module deliberately performs no database access and accepts only records
 * supplied by a trusted server-side repository after authenticating the member.
 * Never pass client-submitted subscription or entitlement objects here.
 */

export type BillingSubscription = {
  id: string;
  member_id: string;
  status: string;
  current_period_start: string | null;
  current_period_end: string | null;
};

export type BillingEntitlement = {
  member_id: string;
  entitlement_key: string;
  source_type: "subscription" | "one_time_purchase" | "admin_grant" | "promotion" | "free_plan";
  source_subscription_id: string | null;
  starts_at: string;
  ends_at: string | null;
  revoked_at: string | null;
};

export type EntitlementResolutionInput = {
  memberId: string;
  entitlements: readonly BillingEntitlement[];
  subscriptions: readonly BillingSubscription[];
  now?: Date;
};

function parseTimestamp(value: string | null): number | null {
  if (value === null) return null;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function isWithinWindow(startsAt: string, endsAt: string | null, now: number): boolean {
  const start = parseTimestamp(startsAt);
  const end = parseTimestamp(endsAt);
  return start !== null && start <= now && (endsAt === null || (end !== null && end > now));
}

function subscriptionIsCurrent(
  entitlement: BillingEntitlement,
  subscriptionsById: ReadonlyMap<string, BillingSubscription>,
  memberId: string,
  now: number,
): boolean {
  // One-time purchase grants are not trusted until a payment-attempt lookup
  // verifies a succeeded, non-refunded transaction. That repository path is
  // intentionally not implemented yet, so fail closed rather than granting
  // access from an entitlement row alone.
  if (entitlement.source_type === "one_time_purchase") return false;
  if (entitlement.source_type !== "subscription") return true;
  if (!entitlement.source_subscription_id) return false;

  const subscription = subscriptionsById.get(entitlement.source_subscription_id);
  if (!subscription || subscription.member_id !== memberId) return false;
  if (subscription.status !== "active" && subscription.status !== "trialing") return false;

  const periodStart = parseTimestamp(subscription.current_period_start);
  const periodEnd = parseTimestamp(subscription.current_period_end);
  // A paid subscription without a verifiable current period must fail closed.
  if (periodEnd === null || periodEnd <= now) return false;
  if (subscription.current_period_start !== null && (periodStart === null || periodStart > now)) return false;
  return true;
}

/**
 * Returns unique entitlement keys currently valid for memberId.
 * Cancellation-at-period-end remains valid until the recorded period end;
 * the database's subscription row is the authoritative lifecycle source.
 */
export function resolveEffectiveEntitlements(input: EntitlementResolutionInput): string[] {
  const now = (input.now ?? new Date()).getTime();
  if (!Number.isFinite(now) || !input.memberId) return [];

  const subscriptionsById = new Map(input.subscriptions.map((subscription) => [subscription.id, subscription]));
  const keys = new Set<string>();

  for (const entitlement of input.entitlements) {
    if (entitlement.member_id !== input.memberId || entitlement.revoked_at !== null) continue;
    if (!/^[a-z][a-z0-9_.-]{1,63}$/.test(entitlement.entitlement_key)) continue;
    if (!isWithinWindow(entitlement.starts_at, entitlement.ends_at, now)) continue;
    if (!subscriptionIsCurrent(entitlement, subscriptionsById, input.memberId, now)) continue;
    keys.add(entitlement.entitlement_key);
  }

  return [...keys].sort();
}

export function hasEffectiveEntitlement(
  input: EntitlementResolutionInput,
  entitlementKey: string,
): boolean {
  if (!/^[a-z][a-z0-9_.-]{1,63}$/.test(entitlementKey)) return false;
  return resolveEffectiveEntitlements(input).includes(entitlementKey);
}
