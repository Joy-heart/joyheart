import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { GET } from "../app/api/membership/summary/route.ts";
import { membershipAuth } from "./membership-summary-server-mock.mjs";
import { membershipAdmin } from "./membership-summary-admin-mock.mjs";

const memberA = { id: "11111111-1111-4111-8111-111111111111" };
const memberB = { id: "22222222-2222-4222-8222-222222222222" };
function request() { return { headers: new Headers() }; }
beforeEach(() => {
  Object.assign(membershipAuth, { user: null, error: null, throws: false, calls: 0 });
  Object.assign(membershipAdmin, { calls: 0, results: {}, errors: {}, throws: false, queries: [] });
});

test("rejects unauthenticated requests before any billing query", async () => {
  const response = await GET(request() as never);
  assert.equal(response.status, 401);
  assert.equal(membershipAdmin.calls, 0);
});

test("does not disclose another member's subscription or entitlements", async () => {
  membershipAuth.user = memberA;
  membershipAdmin.results.member_subscriptions = { data: [{ id: "sub-b", member_id: memberB.id, plan_key: "elite", status: "active", current_period_start: "2027-01-01T00:00:00Z", current_period_end: "2027-02-01T00:00:00Z" }] };
  membershipAdmin.results.membership_plans = { data: [{ plan_key: "free", display_name: "Free", is_active: true, feature_catalogue: {} }] };
  membershipAdmin.results.member_entitlements = { data: [{ member_id: memberB.id, entitlement_key: "discovery.advanced_filters", source_type: "promotion", starts_at: null, ends_at: null, revoked_at: null }] };
  const response = await GET(request() as never);
  const payload = await response.json();
  assert.equal(response.status, 200);
  assert.equal(payload.membership.planKey, "free");
  assert.deepEqual(payload.membership.entitlements, []);
  for (const table of ["member_subscriptions", "member_entitlements"]) {
    const query = membershipAdmin.queries.find((item) => item.table === table);
    assert.ok(query?.filters.some(([column, operator, value]) => column === "member_id" && operator === "eq" && value === memberA.id));
  }
});

test("returns the Free membership when no active subscription exists", async () => {
  membershipAuth.user = memberA;
  membershipAdmin.results.membership_plans = { data: [{ plan_key: "free", display_name: "Free", description: "Core features", is_active: true, feature_catalogue: {} }] };
  const response = await GET(request() as never);
  const payload = await response.json();
  assert.equal(response.status, 200);
  assert.equal(payload.membership.planKey, "free");
  assert.equal(payload.membership.planName, "Free");
  assert.equal(payload.membership.status, "free");
  assert.equal(payload.membership.currentPeriodEnd, null);
});

test("fails closed when the service-role client is unavailable", async () => {
  membershipAuth.user = memberA;
  membershipAdmin.throws = true;
  const response = await GET(request() as never);
  assert.equal(response.status, 503);
  assert.match((await response.json()).error, /temporarily unavailable/i);
});

test("fails closed when a billing database query fails", async () => {
  membershipAuth.user = memberA;
  membershipAdmin.errors.member_subscriptions = new Error("database detail must not leak");
  const response = await GET(request() as never);
  assert.equal(response.status, 503);
  assert.doesNotMatch(JSON.stringify(await response.json()), /database detail/);
});
