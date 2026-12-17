import { redirect } from "next/navigation";
import StaffReportReview, { type MemberReportSummary } from "@/app/components/staff/StaffReportReview";
import { createSupabaseServerClient } from "@/app/lib/supabase/server";
import { staffReportNavigation } from "@/app/lib/staff/staff-dashboard";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const metadata = { title: "Member reports | JoyHeart", robots: { index: false, follow: false } };

const STAFF_ROLES = ["moderator", "admin", "super_admin"] as const;
type ReportRole = (typeof STAFF_ROLES)[number];

export default async function StaffReportsPage() {
  const supabase = await createSupabaseServerClient();
  const { data: { user }, error: userError } = await supabase.auth.getUser();
  if (userError || !user?.email_confirmed_at) redirect("/login?next=%2Fstaff%2Freports");

  const { data: role, error: roleError } = await supabase.rpc("joyheart_current_staff_role");
  if (roleError || typeof role !== "string" || !STAFF_ROLES.includes(role as ReportRole)) redirect("/account");
  const staffRole = role as ReportRole;

  const { data, error } = await supabase.rpc("joyheart_list_member_reports", { p_limit: 50 });
  const reports = Array.isArray(data) ? data as MemberReportSummary[] : [];

  return (
    <StaffReportReview
      role={staffRole}
      navigation={staffReportNavigation(staffRole)}
      initialReports={reports}
      initialError={error ? "Reports could not be loaded. Please refresh and try again." : null}
    />
  );
}
