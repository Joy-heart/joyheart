import type { NextRequest } from "next/server";
import { createSupabaseAdminClient } from "@/app/lib/supabase/admin";
import { createSupabaseServerClient } from "@/app/lib/supabase/server";
import { resolveEffectiveEntitlements } from "@/app/lib/billing/entitlements";

export const dynamic = "force-dynamic";

const HEADERS = {
  "Cache-Control": "private, no-store",
  "Referrer-Policy": "no-referrer",
  "X-Content-Type-Options": "nosniff",
};

function json(body: unknown, status = 200) {
  return Response.json(body, { status, headers: HEADERS });
}

/**
 * Returns a safe membership summary for the authenticated member only.
 * Member identity always comes from Supabase's verified server-side session.
 * Billing tables are queried only with the existing server-only admin client;
 * no billing identifiers or provider metadata are returned to the browser.
 */
export async function GET(_request: NextRequest) {
  let userId: string;
  try {
    const authClient = await createSupabaseServerClient();
    const { data, error } = await authClient.auth.getUser();
    if (error || !data.user) return json({ error: "Please sign in to view membership." }, 401);
    userId = data.user.id;
  } catch {
    return json({ error: "Membership is temporarily unavailable." }, 503);
  }

  try {
    const admin = createSupabaseAdminClient();
    const now = new Date();

    const { data: subscriptions, error: subscriptionError } = await admin
      .from("member_subscriptions")
      .select("id, member_id, plan_key, status, current_period_start, current_period_end, cancel_at_period_end")
      .eq("member_id", userId)
      .in("status", ["active", "trialing"])
      .order("created_at", { ascending: false })
      .limit(5);

    if (subscriptionError) throw subscriptionError;

    const currentSubscription = (subscriptions ?? []).find((row) => {
      if (!row.current_period_end) return false;
      const end = Date.parse(row.current_period_end);
      const start = row.current_period_start ? Date.parse(row.current_period_start) : null;
      return Number.isFinite(end) && end > now.getTime()
        && (start === null || (Number.isFinite(start) && start <= now.getTime()));
    }) ?? null;

    const selectedPlanKey = currentSubscription?.plan_key ?? "free";
    const { data: plan, error: planError } = await admin
      .from("membership_plans")
      .select("plan_key, display_name, description, is_active, feature_catalogue")
      .eq("plan_key", selectedPlanKey)
      .maybeSingle();

    if (planError) throw planError;

    const effectivePlan = plan?.is_active ? plan : null;
    const { data: entitlementRows, error: entitlementError } = await admin
      .from("member_entitlements")
      .select("member_id, entitlement_key, source_type, source_subscription_id, starts_at, ends_at, revoked_at")
      .eq("member_id", userId)
      .is("revoked_at", null)
      .limit(500);

    if (entitlementError) throw entitlementError;

    const entitlements = resolveEffectiveEntitlements({
      memberId: userId,
      entitlements: entitlementRows ?? [],
      subscriptions: subscriptions ?? [],
      now,
    });

    return json({
      membership: {
        planKey: effectivePlan?.plan_key ?? "free",
        planName: effectivePlan?.display_name ?? "Free",
        description: effectivePlan?.description ?? "Core JoyHeart connection and safety features.",
        features: effectivePlan?.feature_catalogue ?? {},
        status: effectivePlan && currentSubscription ? currentSubscription.status : "free",
        currentPeriodEnd: effectivePlan && currentSubscription ? currentSubscription.current_period_end : null,
        cancelAtPeriodEnd: Boolean(effectivePlan && currentSubscription?.cancel_at_period_end),
        entitlements: effectivePlan ? entitlements : [],
      },
    });
  } catch {
    // Fail closed: never infer paid access from a failed billing query.
    return json({ error: "Membership is temporarily unavailable. Please try again." }, 503);
  }
}
