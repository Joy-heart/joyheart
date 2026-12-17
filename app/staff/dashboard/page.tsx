import { redirect } from "next/navigation";
import { createSupabaseServerClient } from "@/app/lib/supabase/server";

export const dynamic = "force-dynamic";
export const revalidate = 0;

function roleLabel(role: "admin" | "super_admin") {
  return role === "super_admin" ? "Super Admin" : "Admin";
}

export default async function StaffDashboardPage() {
  const supabase = await createSupabaseServerClient();
  const { data: { user }, error: userError } = await supabase.auth.getUser();
  if (userError || !user?.email_confirmed_at) redirect("/login?next=%2Fstaff%2Fdashboard");

  const { data: role, error: roleError } = await supabase.rpc("joyheart_current_staff_role");
  if (roleError || (role !== "admin" && role !== "super_admin")) redirect("/account");

  return (
    <main className="staff-review-page">
      <section className="staff-review-shell">
        <p className="staff-review-eyebrow">JoyHeart staff</p>
        <h1>Staff dashboard</h1>
        <p className="staff-review-intro">You are signed in as {roleLabel(role)}. This page only links to staff tools that exist today.</p>
        <ul className="staff-dashboard-links">
          <li><a href="/staff/photos">Review pending photos</a></li>
          {role === "super_admin" && <li><a href="/staff/roles">Manage staff roles</a></li>}
        </ul>
      </section>
    </main>
  );
}
