import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { GET } from "../app/api/staff/billing/oversight/route.ts";
import { staffBillingAuth } from "./staff-billing-oversight-server-mock.mjs";
import { staffBillingAdmin } from "./staff-billing-oversight-admin-mock.mjs";

const verifiedUser = { id: "11111111-1111-4111-8111-111111111111", email_confirmed_at: "2027-01-01T00:00:00Z" };
beforeEach(() => {
  Object.assign(staffBillingAuth, { user: null, error: null, role: null, roleError: null, throws: false });
  Object.assign(staffBillingAdmin, { throws: false, errors: {}, calls: [] });
});

test("rejects unauthenticated requests before billing queries", async () => {
  const response = await GET();
  assert.equal(response.status, 401);
  assert.equal(staffBillingAdmin.calls.length, 0);
});

test("rejects unverified accounts", async () => {
  staffBillingAuth.user = { id: verifiedUser.id };
  staffBillingAuth.role = "admin";
  const response = await GET();
  assert.equal(response.status, 403);
  assert.equal(staffBillingAdmin.calls.length, 0);
});

test("rejects members and moderators", async () => {
  staffBillingAuth.user = verifiedUser;
  for (const role of ["member", "moderator", null]) {
    staffBillingAuth.role = role;
    const response = await GET();
    assert.equal(response.status, 403);
  }
  assert.equal(staffBillingAdmin.calls.length, 0);
});

for (const role of ["admin", "super_admin"]) {
  test(`allows verified ${role} to read aggregate oversight only`, async () => {
    staffBillingAuth.user = verifiedUser;
    staffBillingAuth.role = role;
    const response = await GET();
    const payload = await response.json();
    assert.equal(response.status, 200);
    assert.equal(payload.oversight.mode, "read_only");
    assert.equal(payload.oversight.paymentsEnabled, false);
    assert.equal(payload.oversight.activePriceCount, 0);
    assert.deepEqual(payload.oversight.plans.map((plan: { planKey: string }) => plan.planKey), ["free", "premium"]);
    assert.equal(payload.oversight.subscriptions.active, 2);
    assert.equal(payload.oversight.subscriptions.trialing, 1);
    assert.doesNotMatch(JSON.stringify(payload), /member_id|provider_reference|customer_reference|email|payment_attempt/i);
    assert.ok(staffBillingAdmin.calls.every((query: { table: string }) => ["membership_plans", "membership_prices", "member_subscriptions"].includes(query.table)));

    const priceQuery = staffBillingAdmin.calls.find((query: { table: string }) => query.table === "membership_prices");
    assert.ok(priceQuery?.filters.some(([column]: [string, unknown]) => column === "is_active"));
    assert.equal(priceQuery?.orFilters.length, 2);
    const activeQuery = staffBillingAdmin.calls.find((query: { table: string; filters: [string, unknown][] }) => query.table === "member_subscriptions" && query.filters.some(([column, value]) => column === "status" && value === "active"));
    assert.ok(activeQuery?.filters.some(([column]) => column === "current_period_end"));
    assert.equal(activeQuery?.orFilters.length, 1);
  });
}

test("returns 503 without leaking database details when an aggregate query fails", async () => {
  staffBillingAuth.user = verifiedUser;
  staffBillingAuth.role = "admin";
  staffBillingAdmin.errors.member_subscriptions = new Error("sensitive database detail");
  const response = await GET();
  assert.equal(response.status, 503);
  assert.doesNotMatch(JSON.stringify(await response.json()), /sensitive database detail/);
});

test("returns 503 when the service-role client is unavailable", async () => {
  staffBillingAuth.user = verifiedUser;
  staffBillingAuth.role = "super_admin";
  staffBillingAdmin.throws = true;
  const response = await GET();
  assert.equal(response.status, 503);
});
