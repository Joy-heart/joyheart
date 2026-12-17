import { redirect } from "next/navigation";
import { createSupabaseServerClient } from "@/app/lib/supabase/server";
import StaffRoleManager, { type StaffAssignment, type StaffAuditEntry } from "@/app/components/staff/StaffRoleManager";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const metadata = { title: "Staff roles | JoyHeart", robots: { index: false, follow: false } };

export default async function StaffRolesPage() {
  const supabase = await createSupabaseServerClient();
  const { data: { user }, error: userError } = await supabase.auth.getUser();
  if (userError || !user?.email_confirmed_at) redirect("/login?next=%2Fstaff%2Froles");

  const { data: isSuperAdmin, error: roleError } = await supabase.rpc("joyheart_is_active_super_admin");
  if (roleError || isSuperAdmin !== true) redirect("/account");

  const [staffResult, historyResult] = await Promise.all([
    supabase.rpc("joyheart_list_staff_roles"),
    supabase.rpc("joyheart_list_staff_role_audit"),
  ]);
  if (staffResult.error || historyResult.error) {
    throw new Error("The staff directory could not be loaded.");
  }

  return (
    <StaffRoleManager
      initialStaff={(staffResult.data ?? []) as StaffAssignment[]}
      initialHistory={(historyResult.data ?? []) as StaffAuditEntry[]}
    />
  );
}
