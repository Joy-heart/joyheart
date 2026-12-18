import { NextResponse, type NextRequest } from "next/server";
import { createSupabaseServerClient } from "@/app/lib/supabase/server";

export const dynamic = "force-dynamic";

const profileIdPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function POST(request: NextRequest) {
  const origin = request.headers.get("origin");
  if (!origin || origin !== request.nextUrl.origin || request.headers.get("sec-fetch-site") === "cross-site") {
    return NextResponse.json({ error: "Cross-origin requests are not allowed." }, { status: 403 });
  }

  const supabase = await createSupabaseServerClient();
  const { data: { user }, error: userError } = await supabase.auth.getUser();
  if (userError || !user?.email_confirmed_at) {
    return NextResponse.json({ error: "Please sign in with a verified staff account." }, { status: 401 });
  }

  const { data: role, error: roleError } = await supabase.rpc("joyheart_current_staff_role");
  if (roleError || (role !== "admin" && role !== "super_admin")) {
    return NextResponse.json({ error: "Only an Admin or Super Admin can publish a profile." }, { status: 403 });
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid request." }, { status: 400 });
  }
  const profileId = body && typeof body === "object" && "profileId" in body ? body.profileId : null;
  if (typeof profileId !== "string" || !profileIdPattern.test(profileId) || profileId === user.id) {
    return NextResponse.json({ error: "A different member profile is required." }, { status: 400 });
  }

  const { data, error } = await supabase.rpc("joyheart_publish_member_profile", { p_profile_id: profileId });
  if (error) {
    const message = error.message ?? "";
    if (/schema cache|could not find the function/i.test(message)) {
      return NextResponse.json({ error: "Profile publication is not available yet. Nothing was published." }, { status: 503 });
    }
    if (message.includes("JOYHEART_CANNOT_PUBLISH_OWN_PROFILE")) {
      return NextResponse.json({ error: "You cannot publish your own profile." }, { status: 403 });
    }
    if (message.includes("JOYHEART_STAFF_REQUIRED")) {
      return NextResponse.json({ error: "Only an Admin or Super Admin can publish a profile." }, { status: 403 });
    }
    if (message.includes("JOYHEART_PROFILE_NOT_READY")) {
      return NextResponse.json({ error: "This profile is not complete enough to publish. It needs a confirmed active account, the required details, six compatibility answers, and an approved photo." }, { status: 409 });
    }
    return NextResponse.json({ error: "This profile is not waiting for publication." }, { status: 409 });
  }
  if (data !== "published") {
    return NextResponse.json({ error: "This profile was not published." }, { status: 409 });
  }
  return NextResponse.json({ success: true, status: "published" });
}
