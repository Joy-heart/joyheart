import { redirect } from "next/navigation";
import StaffDashboard from "@/app/components/staff/StaffDashboard";
import { createSupabaseServerClient } from "@/app/lib/supabase/server";
import { dashboardAccess, staffDashboardTools, type LeadershipRole } from "@/app/lib/staff/staff-access";
import { staffActivityView, staffConsoleNavigation, staffDashboardMetrics, type StaffAuditRow } from "@/app/lib/staff/staff-dashboard";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const metadata = {
  title: "Staff dashboard",
  robots: {
    index: false,
    follow: false,
    noarchive: true,
    nosnippet: true,
    googleBot: {
      index: false,
      follow: false,
      noimageindex: true,
      noarchive: true,
      nosnippet: true,
    },
  },
};

type StaffRow = { is_active?: unknown };

export default async function StaffDashboardPage() {
  const supabase = await createSupabaseServerClient();
  const { data: { user }, error: userError } = await supabase.auth.getUser();
  const signedIn = !userError && Boolean(user);
  const { data: role, error: roleError } = signedIn
    ? await supabase.rpc("joyheart_current_staff_role")
    : { data: null, error: null };
  const decision = dashboardAccess({
    signedIn,
    emailVerified: Boolean(user?.email_confirmed_at),
    role: !roleError && typeof role === "string" ? role : null,
  });
  if (decision === "login") redirect("/login?next=%2Fstaff%2Fdashboard");
  if (decision !== "dashboard") redirect("/account");

  const leadership = role as LeadershipRole;
  const pending = await supabase
    .from("profile_photos")
    .select("id", { count: "exact", head: true })
    .eq("moderation_status", "pending")
    .neq("user_id", user?.id ?? "");
  const pendingPhotos = pending.error || pending.count === null
    ? { available: false, count: null }
    : { available: true, count: pending.count };

  const waiting = await supabase.rpc("joyheart_list_profiles_pending_publication");
  const pendingPublication = waiting.error || !Array.isArray(waiting.data)
    ? { available: false, count: null }
    : { available: true, count: waiting.data.length };

  let staffDirectory: { available: boolean; active: number; inactive: number } | null = null;
  let audit: { available: boolean; entries: StaffAuditRow[] } | null = null;
  if (leadership === "super_admin") {
    const [staffResult, historyResult] = await Promise.all([
      supabase.rpc("joyheart_list_staff_roles"),
      supabase.rpc("joyheart_list_staff_role_audit"),
    ]);
    staffDirectory = summarizeStaff(staffResult.error ? null : staffResult.data);
    audit = historyResult.error
      ? { available: false, entries: [] }
      : { available: true, entries: auditRows(historyResult.data) };
  }

  return (
    <StaffDashboard
      email={user?.email ?? ""}
      role={leadership}
      navigation={staffConsoleNavigation(leadership)}
      metrics={staffDashboardMetrics({ role: leadership, pendingPhotos, pendingPublication, staffDirectory })}
      tools={staffDashboardTools(leadership)}
      activity={staffActivityView(leadership, audit)}
    />
  );
}

function summarizeStaff(data: unknown) {
  if (!Array.isArray(data)) return { available: false, active: 0, inactive: 0 };
  let active = 0;
  let inactive = 0;
  for (const row of data as StaffRow[]) {
    if (row?.is_active === true) active += 1;
    else if (row?.is_active === false) inactive += 1;
  }
  return { available: true, active, inactive };
}

function auditRows(data: unknown): StaffAuditRow[] {
  if (!Array.isArray(data)) return [];
  return data.flatMap((row) => {
    if (!row || typeof row !== "object") return [];
    const entry = row as Record<string, unknown>;
    if (typeof entry.action !== "string" || typeof entry.created_at !== "string") return [];
    return [{
      id: typeof entry.id === "number" || typeof entry.id === "string" ? entry.id : entry.created_at,
      actor_email: typeof entry.actor_email === "string" ? entry.actor_email : null,
      target_email: typeof entry.target_email === "string" ? entry.target_email : null,
      action: entry.action,
      previous_role: typeof entry.previous_role === "string" ? entry.previous_role : null,
      new_role: typeof entry.new_role === "string" ? entry.new_role : null,
      created_at: entry.created_at,
    }];
  });
}
