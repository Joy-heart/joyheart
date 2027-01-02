import { createSupabaseAdminClient } from "@/app/lib/supabase/admin";
import { createSupabaseServerClient } from "@/app/lib/supabase/server";

export const dynamic = "force-dynamic";
export const revalidate = 0;

const HEADERS = {
  "Cache-Control": "private, no-store",
  "Referrer-Policy": "no-referrer",
  "X-Content-Type-Options": "nosniff",
};

function json(body: unknown, status = 200) {
  return Response.json(body, { status, headers: HEADERS });
}

/**
 * Leadership-only, aggregate billing oversight. This endpoint deliberately
 * excludes member identities, payment attempts, provider references, webhook
 * payloads, and audit metadata. It is read-only and never changes billing.
 */
export async function GET() {
  let supabase;
  try {
    supabase = await createSupabaseServerClient();
    const { data: { user }, error: authError } = await supabase.auth.getUser();
    if (authError || !user) return json({ error: "Please sign in." }, 401);
    if (!user.email_confirmed_at) return json({ error: "Verified staff access is required." }, 403);

    const { data: role, error: roleError } = await supabase.rpc("joyheart_current_staff_role");
    if (roleError || (role !== "admin" && role !== "super_admin")) {
      return json({ error: "You do not have permission to view billing oversight." }, 403);
    }
  } catch {
    return json({ error: "Billing oversight is temporarily unavailable." }, 503);
  }

  try {
    const admin = createSupabaseAdminClient();
    const nowIso = new Date().toISOString();
    const currentPeriod = (status: "active" | "trialing") =>
      admin.from("member_subscriptions")
        .select("id", { count: "exact", head: true })
        .eq("status", status)
        .gt("current_period_end", nowIso)
        .or(`current_period_start.is.null,current_period_start.lte.${nowIso}`);

    const [plans, activePrices, pending, trialing, active, pastDue, paused, cancelled, expired] = await Promise.all([
      admin.from("membership_plans")
        .select("plan_key, display_name, description, is_active, display_order")
        .order("display_order", { ascending: true }),
      admin.from("membership_prices")
        .select("id", { count: "exact", head: true })
        .eq("is_active", true)
        .or(`effective_from.is.null,effective_from.lte.${nowIso}`)
        .or(`effective_until.is.null,effective_until.gt.${nowIso}`),
      admin.from("member_subscriptions").select("id", { count: "exact", head: true }).eq("status", "pending"),
      currentPeriod("trialing"),
      currentPeriod("active"),
      admin.from("member_subscriptions").select("id", { count: "exact", head: true }).eq("status", "past_due"),
      admin.from("member_subscriptions").select("id", { count: "exact", head: true }).eq("status", "paused"),
      admin.from("member_subscriptions").select("id", { count: "exact", head: true }).eq("status", "cancelled"),
      admin.from("member_subscriptions").select("id", { count: "exact", head: true }).eq("status", "expired"),
    ]);

    const results = [plans, activePrices, pending, trialing, active, pastDue, paused, cancelled, expired];
    if (results.some((result) => result.error)) throw new Error("Billing oversight query failed");

    const safePlans = (plans.data ?? []).map((plan) => ({
      planKey: plan.plan_key,
      displayName: plan.display_name,
      description: plan.description,
      active: plan.is_active === true,
      displayOrder: plan.display_order,
    }));

    return json({
      oversight: {
        plans: safePlans,
        activePriceCount: activePrices.count ?? 0,
        subscriptions: {
          pending: pending.count ?? 0,
          trialing: trialing.count ?? 0,
          active: active.count ?? 0,
          pastDue: pastDue.count ?? 0,
          paused: paused.count ?? 0,
          cancelled: cancelled.count ?? 0,
          expired: expired.count ?? 0,
        },
        paymentsEnabled: false,
        mode: "read_only",
      },
    });
  } catch {
    return json({ error: "Billing oversight is temporarily unavailable." }, 503);
  }
}
