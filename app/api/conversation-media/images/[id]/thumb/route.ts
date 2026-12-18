import { type NextRequest } from "next/server";
import {
  UUID,
  adminClient,
  missingImage,
  readStoredObject,
  requireVerifiedUser,
  webpResponse,
} from "@/app/lib/messaging/conversation-media-server";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  if (request.headers.get("sec-fetch-site") === "cross-site") return missingImage();
  const { id } = await context.params;
  if (!UUID.test(id)) return missingImage();
  const { supabase, user } = await requireVerifiedUser();
  if (!user) return missingImage();
  const { data: access, error } = await supabase.rpc("joyheart_authorize_conversation_image", {
    p_media_id: id,
    p_variant: "thumb",
  });
  if (error || access !== "thumb") return missingImage();
  let admin;
  try { admin = adminClient(); }
  catch { return missingImage(); }
  const { data: rows, error: locationError } = await admin.rpc("joyheart_conversation_image_location", {
    p_user_id: user.id,
    p_media_id: id,
    p_variant: "thumb",
  });
  const location = Array.isArray(rows) ? rows[0] : null;
  if (locationError || !location?.storage_bucket || !location.object_path) return missingImage();
  const bytes = await readStoredObject(admin, location.storage_bucket, location.object_path);
  if (!bytes) return missingImage();
  return webpResponse(bytes);
}
