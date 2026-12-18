import { createSupabaseServerClient } from "@/app/lib/supabase/server";
import { createSupabaseAdminClient } from "@/app/lib/supabase/admin";
import { deliverApprovedPhoto, selectConversationPhoto, type ApprovedPhotoCandidate } from "@/app/lib/photos/approved-photo";

export const dynamic = "force-dynamic";
export const revalidate = 0;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function miss(status: 401 | 404 | 503) {
  return new Response(null, {
    status,
    headers: { "Cache-Control": status === 404 ? "private, no-store" : "no-store", "Referrer-Policy": "no-referrer" },
  });
}

export async function GET(
  _request: Request,
  context: { params: Promise<{ memberId: string }> },
) {
  const { memberId } = await context.params;
  if (!UUID.test(memberId)) return miss(404);

  const supabase = await createSupabaseServerClient();
  const { data: { user }, error: authError } = await supabase.auth.getUser();
  if (authError || !user?.email_confirmed_at) return miss(401);

  let admin;
  try { admin = createSupabaseAdminClient(); }
  catch { return miss(503); }

  // The public delivery RPC refuses self-access. A member's own avatar uses
  // only that member's approved rows. Everyone else still goes through the RPC,
  // which rechecks approval, publication, match access and blocks.
  let ownPhotos: ApprovedPhotoCandidate[] = [];
  let participantPhoto: { storage_path?: string | null; mime_type?: string | null } | null = null;
  if (user.id === memberId) {
    const { data, error } = await admin.from("profile_photos")
      .select("id,created_at,moderation_status,storage_path,mime_type,user_id")
      .eq("user_id", user.id)
      .eq("moderation_status", "approved")
      .order("created_at", { ascending: true })
      .order("id", { ascending: true })
      .limit(5);
    if (error) return miss(404);
    ownPhotos = (data ?? []) as ApprovedPhotoCandidate[];
  } else {
    const { data, error } = await admin.rpc("joyheart_get_member_primary_photo", {
      p_member_id: memberId,
      p_viewer_id: user.id,
    });
    if (error) return miss(404);
    const row = Array.isArray(data) ? data[0] : data;
    participantPhoto = row ?? null;
  }

  const selected = selectConversationPhoto({
    viewerId: user.id,
    memberId,
    ownPhotos,
    participantPhoto,
  });
  if (!selected) return miss(404);

  return deliverApprovedPhoto({
    storagePath: selected.storagePath,
    mimeType: selected.mimeType,
    createSignedUrl: (path, expiresIn) => admin.storage.from("joyheart-profile-photos").createSignedUrl(path, expiresIn),
  });
}
