import test from "node:test";
import assert from "node:assert/strict";
import { hasEffectiveEntitlement, resolveEffectiveEntitlements } from "../app/lib/billing/entitlements.ts";

const now = new Date("2027-01-01T12:00:00.000Z");
const subscription = {
  id: "sub-1",
  member_id: "member-1",
  status: "active",
  current_period_start: "2027-01-01T00:00:00.000Z",
  current_period_end: "2027-02-01T00:00:00.000Z",
};
const entitlement = {
  member_id: "member-1",
  entitlement_key: "discovery.advanced_filters",
  source_type: "subscription" as const,
  source_subscription_id: "sub-1",
  starts_at: "2027-01-01T00:00:00.000Z",
  ends_at: "2027-02-01T00:00:00.000Z",
  revoked_at: null,
};

test("grants an entitlement from a current active subscription", () => {
  assert.deepEqual(resolveEffectiveEntitlements({ memberId: "member-1", entitlements: [entitlement], subscriptions: [subscription], now }), ["discovery.advanced_filters"]);
});

test("keeps access during a paid period even if cancellation was requested", () => {
  assert.equal(hasEffectiveEntitlement({ memberId: "member-1", entitlements: [entitlement], subscriptions: [subscription], now }, entitlement.entitlement_key), true);
});

test("rejects entitlements for another member", () => {
  assert.deepEqual(resolveEffectiveEntitlements({ memberId: "member-2", entitlements: [entitlement], subscriptions: [subscription], now }), []);
});

test("rejects cancelled, past-due, paused, or expired subscriptions", () => {
  for (const status of ["cancelled", "past_due", "paused", "expired", "pending", "incomplete"]) {
    assert.deepEqual(resolveEffectiveEntitlements({ memberId: "member-1", entitlements: [entitlement], subscriptions: [{ ...subscription, status }], now }), [], status);
  }
});

test("fails closed when subscription period is missing, invalid, or expired", () => {
  for (const current_period_end of [null, "not-a-date", "2027-01-01T11:59:59.000Z"]) {
    assert.deepEqual(resolveEffectiveEntitlements({ memberId: "member-1", entitlements: [entitlement], subscriptions: [{ ...subscription, current_period_end }], now }), []);
  }
});

test("respects entitlement start, end, and revocation timestamps", () => {
  assert.deepEqual(resolveEffectiveEntitlements({ memberId: "member-1", entitlements: [{ ...entitlement, starts_at: "2027-01-01T12:00:01.000Z" }], subscriptions: [subscription], now }), []);
  assert.deepEqual(resolveEffectiveEntitlements({ memberId: "member-1", entitlements: [{ ...entitlement, ends_at: "2027-01-01T12:00:00.000Z" }], subscriptions: [subscription], now }), []);
  assert.deepEqual(resolveEffectiveEntitlements({ memberId: "member-1", entitlements: [{ ...entitlement, revoked_at: "2027-01-01T11:00:00.000Z" }], subscriptions: [subscription], now }), []);
});

test("fails closed for one-time purchases until successful payment is verified", () => {
  const purchase = { ...entitlement, source_type: "one_time_purchase" as const, source_subscription_id: null };
  assert.deepEqual(resolveEffectiveEntitlements({ memberId: "member-1", entitlements: [purchase], subscriptions: [], now }), []);
});

test("accepts current non-subscription grants without a subscription row", () => {
  const promo = { ...entitlement, source_type: "promotion" as const, source_subscription_id: null };
  assert.deepEqual(resolveEffectiveEntitlements({ memberId: "member-1", entitlements: [promo], subscriptions: [], now }), ["discovery.advanced_filters"]);
});

test("rejects subscription references belonging to a different member", () => {
  assert.deepEqual(resolveEffectiveEntitlements({ memberId: "member-1", entitlements: [entitlement], subscriptions: [{ ...subscription, member_id: "member-2" }], now }), []);
});

test("deduplicates keys and rejects malformed entitlement names", () => {
  const duplicate = { ...entitlement, source_type: "promotion" as const, source_subscription_id: null };
  const malformed = { ...duplicate, entitlement_key: "Bad Key" };
  assert.deepEqual(resolveEffectiveEntitlements({ memberId: "member-1", entitlements: [duplicate, duplicate, malformed], subscriptions: [], now }), ["discovery.advanced_filters"]);
});
