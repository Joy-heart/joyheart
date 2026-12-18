import { redirect } from "next/navigation";
import OpeningPromptDesk, { type StaffOpeningPrompt } from "@/app/components/staff/OpeningPromptDesk";
import { createSupabaseServerClient } from "@/app/lib/supabase/server";
import { staffPromptNavigation } from "@/app/lib/staff/staff-dashboard";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const metadata = { title: "Opening prompts | JoyHeart", robots: { index: false, follow: false } };

const STAFF_ROLES = ["moderator", "admin", "super_admin"] as const;
type StaffRole = (typeof STAFF_ROLES)[number];

export default async function StaffOpeningsPage() {
  const supabase = await createSupabaseServerClient();
  const { data: { user }, error: userError } = await supabase.auth.getUser();
  if (userError || !user?.email_confirmed_at) redirect("/login?next=%2Fstaff%2Fopenings");

  const { data: role, error: roleError } = await supabase.rpc("joyheart_current_staff_role");
  if (roleError || typeof role !== "string" || !STAFF_ROLES.includes(role as StaffRole)) redirect("/account");
  const staffRole = role as StaffRole;

  const { data, error } = await supabase
    .from("opening_prompts")
    .select("id,category,mode,title,question,explanation,follow_up,intimacy_level,estimated_minutes,is_active,sort_order")
    .order("sort_order", { ascending: true })
    .limit(80);

  return <OpeningPromptDesk role={staffRole} navigation={staffPromptNavigation(staffRole)} prompts={error ? null : (data ?? []) as StaffOpeningPrompt[]} unavailable={Boolean(error)} />;
}
