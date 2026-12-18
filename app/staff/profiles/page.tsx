import { redirect } from "next/navigation";
import ProfilePublicationQueue, { type PendingProfile } from "@/app/components/staff/ProfilePublicationQueue";
import { createSupabaseServerClient } from "@/app/lib/supabase/server";

export const dynamic = "force-dynamic";
export const revalidate = 0;

type QueueRow = {
  profile_id?: unknown;
  display_name?: unknown;
  age?: unknown;
  country?: unknown;
  approved_photos?: unknown;
  answers_complete?: unknown;
  ready?: unknown;
};

export default async function StaffProfilesPage() {
  const supabase = await createSupabaseServerClient();
  const { data: { user }, error: userError } = await supabase.auth.getUser();
  if (userError || !user?.email_confirmed_at) redirect("/login?next=%2Fstaff%2Fprofiles");

  const { data: role, error: roleError } = await supabase.rpc("joyheart_current_staff_role");
  if (roleError || (role !== "admin" && role !== "super_admin")) redirect("/account");

  const { data, error } = await supabase.rpc("joyheart_list_profiles_pending_publication");
  const profiles: PendingProfile[] = error || !Array.isArray(data)
    ? []
    : data.flatMap((row: QueueRow) => {
      if (typeof row.profile_id !== "string" || typeof row.display_name !== "string") return [];
      return [{
        profileId: row.profile_id,
        displayName: row.display_name,
        age: typeof row.age === "number" ? row.age : Number(row.age ?? 0),
        country: typeof row.country === "string" ? row.country : "",
        approvedPhotos: typeof row.approved_photos === "number" ? row.approved_photos : Number(row.approved_photos ?? 0),
        answersComplete: row.answers_complete === true,
        ready: row.ready === true,
      }];
    });

  return (
    <>
      <p className="staff-admin-link"><a href="/staff/dashboard">Dashboard</a><a href="/staff/photos">Photo review</a></p>
      {error ? <p className="staff-review-notice error" role="status">Profile publication is not available yet. Nothing was published.</p> : null}
      <ProfilePublicationQueue initialProfiles={profiles} />
    </>
  );
}
