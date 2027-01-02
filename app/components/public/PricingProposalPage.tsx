"use client";

import {
  JOYHEART_BOOST_PRICING_PROPOSAL,
  JOYHEART_MEMBERSHIP_PRICING_PROPOSAL,
  JOYHEART_PAYMENTS_ENABLED,
} from "@/app/lib/billing/pricing-proposal";

const money = (amount: number) =>
  amount === 0 ? "Free" : `KSh ${amount.toLocaleString("en-KE")}`;

const cadenceLabels = {
  weekly: "Weekly",
  monthly: "Monthly",
  three_months: "3 months",
} as const;

const membershipDetails = [
  {
    key: "free" as const,
    name: "Free",
    summary: "Start your JoyHeart journey with the essentials.",
    benefits: ["Create and manage your profile", "Set your interests and preferences", "Discover and connect when eligible"],
  },
  {
    key: "premium" as const,
    name: "Premium",
    summary: "A more enhanced discovery and connection experience.",
    benefits: ["Advanced discovery features (planned)", "Enhanced matching experience (planned)", "Advanced Joy AI features (planned)"],
  },
  {
    key: "elite" as const,
    name: "Elite",
    summary: "The highest proposed JoyHeart membership tier.",
    benefits: ["Higher-tier discovery experience (planned)", "Enhanced matching tools (planned)", "Advanced Joy AI experience (planned)"],
  },
];

const boostDetails = [
  { key: "quick" as const, name: "Quick Boost", description: "A short visibility lift." },
  { key: "standard" as const, name: "Standard Boost", description: "More time to be seen in eligible discovery." },
  { key: "super" as const, name: "Super Boost", description: "An extended visibility lift." },
  { key: "premium" as const, name: "Premium Boost", description: "The longest proposed boost duration." },
];

const cardStyle: React.CSSProperties = {
  background: "#fff",
  border: "1px solid #eadde1",
  borderRadius: 18,
  padding: 20,
  boxShadow: "0 8px 24px rgba(63, 24, 39, .05)",
};

export default function PricingProposalPage() {
  return (
    <main style={{ maxWidth: 1080, margin: "0 auto", padding: "36px 18px 64px", color: "#34252b" }}>
      <header style={{ textAlign: "center", maxWidth: 720, margin: "0 auto 30px" }}>
        <p style={{ color: "#9a526b", fontWeight: 750, letterSpacing: ".12em", textTransform: "uppercase", fontSize: 12 }}>JoyHeart membership</p>
        <h1 style={{ fontSize: "clamp(2rem, 6vw, 3.3rem)", lineHeight: 1.08, margin: "10px 0 14px", color: "#57283b" }}>Choose how you connect</h1>
        <p style={{ fontSize: 16, lineHeight: 1.65, color: "#66545b", margin: 0 }}>Start for free, or explore the proposed Premium and Elite plans and optional profile boosts.</p>
      </header>

      <section aria-labelledby="membership-plans-heading">
        <div style={{ marginBottom: 16 }}>
          <h2 id="membership-plans-heading" style={{ fontSize: 25, margin: 0, color: "#57283b" }}>Membership plans</h2>
          <p style={{ color: "#75636a", margin: "7px 0 0" }}>Membership pricing is separate from one-time profile boosts.</p>
        </div>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 245px), 1fr))", gap: 16 }}>
          {membershipDetails.map((plan) => (
            <article key={plan.key} style={{ ...cardStyle, borderColor: plan.key === "premium" ? "#c98ca0" : "#eadde1" }}>
              <p style={{ margin: "0 0 6px", color: "#9a526b", fontSize: 12, fontWeight: 750, letterSpacing: ".1em", textTransform: "uppercase" }}>{plan.key === "elite" ? "Top tier" : plan.key === "premium" ? "Enhanced" : "Start here"}</p>
              <h3 style={{ fontSize: 23, margin: "0 0 8px", color: "#57283b" }}>{plan.name}</h3>
              <p style={{ minHeight: 48, margin: "0 0 16px", color: "#75636a", lineHeight: 1.5 }}>{plan.summary}</p>
              <div style={{ display: "grid", gap: 9, padding: "14px 0", borderTop: "1px solid #f0e7ea", borderBottom: "1px solid #f0e7ea" }}>
                {JOYHEART_MEMBERSHIP_PRICING_PROPOSAL[plan.key].map((price) => (
                  <div key={price.cadence} style={{ display: "flex", justifyContent: "space-between", gap: 12 }}>
                    <span style={{ color: "#75636a" }}>{cadenceLabels[price.cadence]}</span>
                    <strong style={{ color: "#57283b" }}>{money(price.amountKes)}</strong>
                  </div>
                ))}
              </div>
              <ul style={{ paddingLeft: 19, margin: "16px 0 0", lineHeight: 1.7, color: "#59464e" }}>
                {plan.benefits.map((benefit) => <li key={benefit}>{benefit}</li>)}
              </ul>
            </article>
          ))}
        </div>
      </section>

      <section aria-labelledby="boost-plans-heading" style={{ marginTop: 42 }}>
        <div style={{ marginBottom: 16 }}>
          <h2 id="boost-plans-heading" style={{ fontSize: 25, margin: 0, color: "#57283b" }}>Profile Boost packages</h2>
          <p style={{ color: "#75636a", margin: "7px 0 0" }}>Optional one-time purchases, separate from membership.</p>
        </div>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 205px), 1fr))", gap: 14 }}>
          {boostDetails.map((boost) => {
            const price = JOYHEART_BOOST_PRICING_PROPOSAL[boost.key];
            return (
              <article key={boost.key} style={cardStyle}>
                <h3 style={{ margin: "0 0 7px", fontSize: 19, color: "#57283b" }}>{boost.name}</h3>
                <p style={{ margin: "0 0 15px", color: "#75636a", lineHeight: 1.5, minHeight: 45 }}>{boost.description}</p>
                <strong style={{ display: "block", fontSize: 25, color: "#8c405b" }}>{money(price.amountKes)}</strong>
                <span style={{ color: "#75636a", fontSize: 14 }}>{price.durationMinutes === 1440 ? "24 hours" : price.durationMinutes === 180 ? "3 hours" : price.durationMinutes === 60 ? "1 hour" : "30 minutes"}</span>
              </article>
            );
          })}
        </div>
        <p style={{ marginTop: 14, color: "#75636a", lineHeight: 1.6, fontSize: 14 }}>A Boost may increase profile exposure among eligible members. It does not guarantee likes or matches and never overrides another member’s privacy, preferences, blocks or safety settings.</p>
      </section>

      <aside aria-label="Pricing availability" style={{ marginTop: 32, padding: 18, borderRadius: 16, background: "#fbf3f5", border: "1px solid #ead2da" }}>
        <strong style={{ display: "block", color: "#57283b", marginBottom: 6 }}>{JOYHEART_PAYMENTS_ENABLED ? "Payment availability" : "Proposed launch pricing — payments are not available yet"}</strong>
        <p style={{ margin: 0, color: "#66545b", lineHeight: 1.6, fontSize: 14 }}>
          {JOYHEART_PAYMENTS_ENABLED
            ? "Please review the payment terms shown during checkout before purchasing."
            : "These prices are being prepared for review. No checkout or payment collection is enabled, and you cannot purchase a paid membership or Boost yet."}
        </p>
      </aside>
    </main>
  );
}
