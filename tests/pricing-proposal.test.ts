import test from "node:test";
import assert from "node:assert/strict";
import {
  JOYHEART_BOOST_PRICING_PROPOSAL,
  JOYHEART_MEMBERSHIP_PRICING_PROPOSAL,
  JOYHEART_PAYMENTS_ENABLED,
  JOYHEART_PRICING_PROPOSAL_STATUS,
} from "../app/lib/billing/pricing-proposal.ts";

test("membership proposal contains the approved weekly, monthly and three-month prices", () => {
  assert.deepEqual(JOYHEART_MEMBERSHIP_PRICING_PROPOSAL.free.map((item) => item.amountKes), [0, 0, 0]);
  assert.deepEqual(JOYHEART_MEMBERSHIP_PRICING_PROPOSAL.premium.map((item) => item.amountKes), [199, 599, 1499]);
  assert.deepEqual(JOYHEART_MEMBERSHIP_PRICING_PROPOSAL.elite.map((item) => item.amountKes), [400, 999, 2499]);
  for (const plan of Object.values(JOYHEART_MEMBERSHIP_PRICING_PROPOSAL)) {
    assert.deepEqual(plan.map((item) => item.cadence), ["weekly", "monthly", "three_months"]);
  }
});

test("Boost proposal contains the approved durations and one-time prices", () => {
  assert.deepEqual(JOYHEART_BOOST_PRICING_PROPOSAL, {
    quick: { durationMinutes: 30, amountKes: 49 },
    standard: { durationMinutes: 60, amountKes: 79 },
    super: { durationMinutes: 180, amountKes: 149 },
    premium: { durationMinutes: 1440, amountKes: 299 },
  });
});

test("pricing remains proposal-only and payment collection stays disabled", () => {
  assert.equal(JOYHEART_PRICING_PROPOSAL_STATUS, "proposal_only");
  assert.equal(JOYHEART_PAYMENTS_ENABLED, false);
});
