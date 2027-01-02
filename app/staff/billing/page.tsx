import { redirect } from "next/navigation";
import StaffBillingOversight from "@/app/components/staff/StaffBillingOversight";
import { createSupabaseServerClient } from "@/app/lib/supabase/server";
import { staffConsoleNavigation } from "@/app/lib/staff/staff-dashboard";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const metadata = {
  title: "Membership oversight | JoyHeart",
  robots: { index: false, follow: false, noarchive: true, nosnippet: true },
};

export default async function StaffBillingPage() {
  const supabase = await createSupabaseServerClient();
  const { data: { user }, error: userError } = await supabase.auth.getUser();
  if (userError || !user) redirect("/login?next=%2Fstaff%2Fbilling");
  if (!user.email_confirmed_at) redirect("/account");

  const { data: role, error: roleError } = await supabase.rpc("joyheart_current_staff_role");
  if (roleError || (role !== "admin" && role !== "super_admin")) redirect("/account");

  return <StaffBillingOversight role={role} navigation={staffConsoleNavigation(role, "/staff/billing")} />;
}
