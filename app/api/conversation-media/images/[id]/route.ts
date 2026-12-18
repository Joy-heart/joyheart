import { NextResponse, type NextRequest } from "next/server";
import {
  UUID,
  adminClient,
  jsonError,
  missingImage,
  readStoredObject,
  requireVerifiedUser,
  sameOrigin,
  webpResponse,
} from "@/app/lib/messaging/conversation-media-server";

export const dynamic = "force-dynamic";

async function deliver(request: NextRequest, mediaId: string, variant: "image" | "thumb") {
  if (!sameOrigin(request) && request.headers.get("sec-fetch-site") === "cross-site") return missingImage();
  if (!UUID.test(mediaId)) return missingImage();
  const { supabase, user } = await requireVerifiedUser();
  if (!user) return missingImage();
  const { data: access, error } = await supabase.rpc("joyheart_authorize_conversation_image", {
    p_media_id: mediaId,
    p_variant: variant,
  });
  if (error || access !== variant) return missingImage();
  let admin;
  try { admin = adminClient(); }
  catch { return missingImage(); }
  const { data: rows, error: locationError } = await admin.rpc("joyheart_conversation_image_location", {
    p_user_id: user.id,
    p_media_id: mediaId,
    p_variant: variant,
  });
  const location = Array.isArray(rows) ? rows[0] : null;
  if (locationError || !location?.storage_bucket || !location.object_path) return missingImage();
  const bytes = await readStoredObject(admin, location.storage_bucket, location.object_path);
  if (!bytes) return missingImage();
  return webpResponse(bytes);
}

export async function GET(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params;
  return deliver(request, id, "image");
}

export async function DELETE(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  if (!sameOrigin(request)) return jsonError("Cross-origin requests are not allowed.", 403);
  const { id } = await context.params;
  if (!UUID.test(id)) return jsonError("The image could not be removed.", 404);
  const { supabase, user } = await requireVerifiedUser();
  if (!user) return jsonError("Please sign in again.", 401);
  const { error } = await supabase.rpc("joyheart_abandon_image_upload", { p_media_id: id });
  if (error) return jsonError("The image could not be removed.", 409);
  return NextResponse.json({ ok: true }, { headers: { "Cache-Control": "no-store" } });
}
