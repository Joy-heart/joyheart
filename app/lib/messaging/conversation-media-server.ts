import { NextResponse, type NextRequest } from "next/server";
import { createSupabaseAdminClient } from "@/app/lib/supabase/admin";
import { createSupabaseServerClient } from "@/app/lib/supabase/server";
import { validateAndNormalizePhoto, webpThumbnail } from "@/app/lib/photos/image-validation";

export const CONVERSATION_MEDIA_BUCKET = "joyheart-conversation-media";
export const MEDIA_EVIDENCE_BUCKET = "joyheart-media-evidence";
const PHOTO_MAX_BYTES = 5 * 1024 * 1024;
const MAX_MULTIPART_BYTES = PHOTO_MAX_BYTES + 128 * 1024;

export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const PRIVATE_HEADERS = {
  "Cache-Control": "private, no-store",
  "Referrer-Policy": "no-referrer",
  "X-Content-Type-Options": "nosniff",
};

export function sameOrigin(request: NextRequest) {
  const origin = request.headers.get("origin");
  return Boolean(origin && origin === request.nextUrl.origin && request.headers.get("sec-fetch-site") !== "cross-site");
}

export function jsonError(error: string, status: number) {
  return NextResponse.json({ error }, { status, headers: { "Cache-Control": "no-store" } });
}

export function missingImage() {
  return new Response(null, { status: 404, headers: PRIVATE_HEADERS });
}

export async function sha256Hex(bytes: ArrayBuffer) {
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest), (value) => value.toString(16).padStart(2, "0")).join("");
}

export function isWebp(bytes: ArrayBuffer) {
  if (bytes.byteLength < 12) return false;
  const header = new Uint8Array(bytes, 0, 12);
  const riff = String.fromCharCode(header[0], header[1], header[2], header[3]);
  const webp = String.fromCharCode(header[8], header[9], header[10], header[11]);
  return riff === "RIFF" && webp === "WEBP";
}

export function webpResponse(bytes: ArrayBuffer) {
  return new Response(bytes, {
    status: 200,
    headers: { ...PRIVATE_HEADERS, "Content-Type": "image/webp", "Content-Disposition": "inline" },
  });
}

export function uploadFailureMessage(message: string) {
  if (message.includes("JOYHEART_IMAGE_RATE_LIMIT")) return { error: "You have uploaded too many images. Please wait a few minutes.", status: 429 };
  if (message.includes("JOYHEART_IMAGE_QUOTA")) return { error: "This conversation has reached its image limit.", status: 413 };
  if (message.includes("unavailable") || message.includes("Authentication required")) return { error: "This conversation is unavailable.", status: 403 };
  return { error: "The image could not be uploaded.", status: 400 };
}

export async function requireVerifiedUser() {
  const supabase = await createSupabaseServerClient();
  const { data: { user }, error } = await supabase.auth.getUser();
  if (error || !user?.email_confirmed_at) return { supabase, user: null as null };
  return { supabase, user };
}

export function adminClient() {
  return createSupabaseAdminClient();
}

type StorageClient = ReturnType<typeof createSupabaseAdminClient>;

export async function readStoredObject(admin: StorageClient, bucket: string, path: string) {
  const { data, error } = await admin.storage.from(bucket).download(path);
  if (error || !data) return null;
  const bytes = await data.arrayBuffer();
  if (!isWebp(bytes) || bytes.byteLength < 16 || bytes.byteLength > PHOTO_MAX_BYTES) return null;
  return bytes;
}

export async function storeConversationImage(input: ArrayBuffer, declaredType: string) {
  const image = await validateAndNormalizePhoto(input, declaredType);
  const thumb = await webpThumbnail(image.bytes);
  if (Math.max(thumb.width, thumb.height) > 480) {
    throw new Error("The thumbnail is too large.");
  }
  if (image.width > 480 || image.height > 480) {
    if (thumb.bytes.byteLength === image.bytes.byteLength && thumb.width === image.width && thumb.height === image.height) {
      throw new Error("The thumbnail repeated the full image.");
    }
  }
  const reread = await sha256Hex(image.bytes);
  if (reread !== image.sha256Hex) throw new Error("The processed image integrity check failed.");
  return { image, thumb };
}

export { MAX_MULTIPART_BYTES, PHOTO_MAX_BYTES };
