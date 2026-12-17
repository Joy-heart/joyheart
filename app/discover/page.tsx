import { redirect } from "next/navigation";
import { createSupabaseServerClient } from "@/app/lib/supabase/server";
import DiscoveryExperience from "@/app/components/discover/DiscoveryExperience";
export const metadata = { title: "Member area | JoyHeart", robots: { index: false, follow: false } };

export const dynamic = "force-dynamic";
export const revalidate = 0;

export default async function DiscoverPage() {
  const supabase = await createSupabaseServerClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect("/login?next=%2Fdiscover");

  return <main className="member-area"><DiscoveryExperience /></main>;
}
