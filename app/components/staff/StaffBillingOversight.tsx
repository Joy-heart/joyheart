"use client";

import { useCallback, useEffect, useState } from "react";
import StaffSignOut from "@/app/components/staff/StaffSignOut";
import StaffTheme from "@/app/components/staff/StaffTheme";
import type { LeadershipRole } from "@/app/lib/staff/staff-access";
import type { StaffConsoleLink } from "@/app/lib/staff/staff-dashboard";

type Oversight = {
  plans: { planKey: string; displayName: string; description: string; active: boolean; displayOrder: number }[];
  activePriceCount: number;
  subscriptions: Record<"pending" | "trialing" | "active" | "pastDue" | "paused" | "cancelled" | "expired", number>;
  paymentsEnabled: false;
  mode: "read_only";
};

const STATUS_LABELS = [
  ["active", "Active subscriptions"],
  ["trialing", "Trial subscriptions"],
  ["pending", "Pending subscriptions"],
  ["pastDue", "Past due"],
  ["paused", "Paused"],
  ["cancelled", "Cancelled"],
  ["expired", "Expired"],
] as const;

export default function StaffBillingOversight({
  role,
  navigation,
}: {
  role: LeadershipRole;
  navigation: StaffConsoleLink[];
}) {
  const [data, setData] = useState<Oversight | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const response = await fetch("/api/staff/billing/oversight", {
        method: "GET",
        credentials: "same-origin",
        cache: "no-store",
        headers: { Accept: "application/json" },
      });
      if (!response.ok) throw new Error("unavailable");
      const payload = await response.json() as { oversight?: Oversight };
      if (!payload.oversight || payload.oversight.mode !== "read_only") throw new Error("invalid");
      setData(payload.oversight);
    } catch {
      setData(null);
      setError("Membership oversight could not be loaded. Refresh and try again.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  return (
    <div className="staff-console">
      <StaffTheme />
      <header className="staff-console-header">
        <a className="staff-console-brand" href="/staff/dashboard">
          <img src="/joyheart-mark.svg" alt="" width="36" height="36" />
          <span>JoyHeart</span>
        </a>
        <p className="staff-console-kicker">Membership oversight</p>
        <div className="staff-console-account">
          <p>{role === "super_admin" ? "Super Admin" : "Admin"}</p>
          <StaffSignOut />
        </div>
        <details className="staff-console-drawer">
          <summary>Menu</summary>
          <nav aria-label="Staff menu">
            {navigation.map((item) => <a key={item.href} href={item.href} aria-current={item.current ? "page" : undefined}>{item.label}</a>)}
          </nav>
        </details>
      </header>
      <div className="staff-console-body">
        <aside className="staff-console-sidebar">
          <p>Navigation</p>
          <nav aria-label="Staff">
            {navigation.map((item) => <a key={item.href} href={item.href} aria-current={item.current ? "page" : undefined}>{item.label}</a>)}
          </nav>
        </aside>
        <main className="staff-console-main">
          <section className="staff-console-welcome">
            <p>Revenue · Read only</p>
            <h1>Membership oversight</h1>
            <p>View plan availability and subscription totals. This page cannot change prices, grant access, cancel memberships, or collect payments.</p>
          </section>

          <section className="staff-billing-safety" aria-label="Payment status">
            <strong>Payments are not enabled</strong>
            <span>Pricing remains a proposal. No checkout or payment collection is available.</span>
          </section>

          {loading ? <section className="staff-console-panel" role="status">Loading membership overview…</section> : null}
          {error ? <section className="staff-console-panel" role="alert"><p>{error}</p><button className="button button-primary" type="button" onClick={() => void load()}>Try again</button></section> : null}

          {data ? (
            <>
              <section className="staff-console-metrics" aria-label="Membership totals">
                <article className="staff-console-card"><span>Active price records</span><strong>{data.activePriceCount}</strong><small>Currently active database price records</small></article>
                <article className="staff-console-card"><span>Active subscriptions</span><strong>{data.subscriptions.active}</strong><small>Subscriptions currently marked active</small></article>
                <article className="staff-console-card"><span>Trial subscriptions</span><strong>{data.subscriptions.trialing}</strong><small>Subscriptions currently trialing</small></article>
              </section>

              <section className="staff-console-panel" aria-label="Plan catalogue">
                <div className="staff-billing-panel-heading"><h2>Plan catalogue</h2><span>{data.plans.length} plans</span></div>
                <div className="staff-billing-plan-list">
                  {data.plans.map((plan) => (
                    <article className="staff-billing-plan" key={plan.planKey}>
                      <div><h3>{plan.displayName}</h3><p>{plan.description}</p></div>
                      <span className={plan.active ? "staff-billing-state active" : "staff-billing-state"}>{plan.active ? "Active" : "Inactive"}</span>
                    </article>
                  ))}
                </div>
                <p className="staff-billing-note">Plan activation and pricing changes are intentionally unavailable in this review stage.</p>
              </section>

              <section className="staff-console-panel" aria-label="Subscription status breakdown">
                <div className="staff-billing-panel-heading"><h2>Subscription status</h2><span>Aggregate counts</span></div>
                <div className="staff-billing-status-list">
                  {STATUS_LABELS.map(([key, label]) => (
                    <div className="staff-billing-status-row" key={key}><span>{label}</span><strong>{data.subscriptions[key]}</strong></div>
                  ))}
                </div>
              </section>
              <p className="staff-billing-refresh"><span>Data is refreshed when this page loads.</span><button type="button" onClick={() => void load()} disabled={loading}>Refresh overview</button></p>
            </>
          ) : null}
        </main>
      </div>
    </div>
  );
}
