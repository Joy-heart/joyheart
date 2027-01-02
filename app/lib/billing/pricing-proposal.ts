/**
 * JoyHeart launch pricing proposal — review/documentation only.
 *
 * IMPORTANT:
 * - These values are not active offers and must not be used by checkout.
 * - Do not seed membership_prices or accept payments from this catalogue.
 * - Boosts are proposed one-time visibility purchases, separate from membership.
 * - Any future boost implementation must preserve blocking, privacy, discovery
 *   preferences, eligibility, and safety rules. Boost does not guarantee matches.
 */

export type MembershipPlanKey = "free" | "premium" | "elite";

export type MembershipPriceProposal = {
  cadence: "weekly" | "monthly" | "three_months";
  amountKes: number;
};

export const JOYHEART_MEMBERSHIP_PRICING_PROPOSAL: Readonly<
  Record<MembershipPlanKey, readonly MembershipPriceProposal[]>
> = {
  free: [
    { cadence: "weekly", amountKes: 0 },
    { cadence: "monthly", amountKes: 0 },
    { cadence: "three_months", amountKes: 0 },
  ],
  premium: [
    { cadence: "weekly", amountKes: 199 },
    { cadence: "monthly", amountKes: 599 },
    { cadence: "three_months", amountKes: 1499 },
  ],
  elite: [
    { cadence: "weekly", amountKes: 400 },
    { cadence: "monthly", amountKes: 999 },
    { cadence: "three_months", amountKes: 2499 },
  ],
};

export type BoostPackageKey =
  | "quick"
  | "standard"
  | "super"
  | "premium";

export type BoostPriceProposal = {
  durationMinutes: number;
  amountKes: number;
};

export const JOYHEART_BOOST_PRICING_PROPOSAL: Readonly<
  Record<BoostPackageKey, BoostPriceProposal>
> = {
  quick: { durationMinutes: 30, amountKes: 49 },
  standard: { durationMinutes: 60, amountKes: 79 },
  super: { durationMinutes: 180, amountKes: 149 },
  premium: { durationMinutes: 1440, amountKes: 299 },
};

export const JOYHEART_PRICING_PROPOSAL_STATUS = "proposal_only" as const;
export const JOYHEART_PAYMENTS_ENABLED = false as const;
