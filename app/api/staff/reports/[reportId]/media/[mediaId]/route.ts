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

export async function GET(request: NextRequest, context: { params: Promise<{ reportId: string; mediaId: string }> }) {
  if (request.headers.get("sec-fetch-site") === "cross-site") return missingImage();
  const { reportId, mediaId } = await context.params;
  if (!UUID.test(reportId) || !UUID.test(mediaId)) return missingImage();
  const { supabase, user } = await requireVerifiedUser();
  if (!user) return missingImage();
  const { data: access, error } = await supabase.rpc("joyheart_authorize_report_image", {
    p_report_id: reportId,
    p_media_id: mediaId,
  });
  if (error || (access !== "live" && access !== "evidence")) return missingImage();
  let admin;
  try { admin = adminClient(); }
  catch { return missingImage(); }
  const { data: rows, error: locationError } = await admin.rpc("joyheart_report_image_location", {
    p_user_id: user.id,
    p_report_id: reportId,
    p_media_id: mediaId,
  });
  const location = Array.isArray(rows) ? rows[0] : null;
  if (locationError || !location || location.access !== access || !location.storage_bucket || !location.object_path) return missingImage();
  const bytes = await readStoredObject(admin, location.storage_bucket, location.object_path);
  if (!bytes) return missingImage();
  return webpResponse(bytes);
}
