import { redirect } from "next/navigation";
import { createSupabaseServerClient } from "@/app/lib/supabase/server";
import { dashboardAccess, roleLabel, staffDashboardTools, type LeadershipRole } from "@/app/lib/staff/staff-access";

export const dynamic = "force-dynamic";
export const revalidate = 0;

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
  return (
    <main className="staff-review-page">
      <section className="staff-review-shell">
        <p className="staff-review-eyebrow">JoyHeart staff</p>
        <h1>Staff dashboard</h1>
        <p className="staff-review-intro">You are signed in as {roleLabel(leadership)}. This page only links to staff tools that exist today.</p>
        <ul className="staff-dashboard-links">
          {staffDashboardTools(leadership).map((tool) => <li key={tool.href}><a href={tool.href}>{tool.label}</a></li>)}
        </ul>
      </section>
    </main>
  );
}
