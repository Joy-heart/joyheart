import { NextResponse, type NextRequest } from "next/server";
import { PhotoValidationError } from "@/app/lib/photos/image-validation";
import { classifyPhotoUploadFailure } from "@/app/lib/photos/photo-upload-failure";
import {
  CONVERSATION_MEDIA_BUCKET,
  MAX_MULTIPART_BYTES,
  PHOTO_MAX_BYTES,
  UUID,
  adminClient,
  jsonError,
  readStoredObject,
  requireVerifiedUser,
  sameOrigin,
  sha256Hex,
  storeConversationImage,
  uploadFailureMessage,
} from "@/app/lib/messaging/conversation-media-server";

export const dynamic = "force-dynamic";

async function readForm(request: NextRequest) {
  const contentType = request.headers.get("content-type") || "";
  if (!/^multipart\/form-data;\s*boundary=/i.test(contentType)) return { error: jsonError("Choose one JPEG, PNG or WebP image.", 400) };
  const contentLength = request.headers.get("content-length");
  if (contentLength !== null) {
    const declaredLength = Number(contentLength);
    if (!Number.isSafeInteger(declaredLength) || declaredLength < 0) return { error: jsonError("The upload request is invalid.", 400) };
    if (declaredLength > MAX_MULTIPART_BYTES) return { error: jsonError("The upload is larger than 5 MB.", 413) };
  }
  const reader = request.body?.getReader();
  if (!reader) return { error: jsonError("The upload form is empty.", 400) };
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    totalBytes += value.byteLength;
    if (totalBytes > MAX_MULTIPART_BYTES) {
      await reader.cancel();
      return { error: jsonError("The upload is larger than 5 MB.", 413) };
    }
    chunks.push(value);
  }
  const body = new Uint8Array(totalBytes);
  let offset = 0;
  for (const chunk of chunks) {
    body.set(chunk, offset);
    offset += chunk.byteLength;
  }
  try {
    const form = await new Response(body, { headers: { "Content-Type": contentType } }).formData();
    return { form };
  } catch {
    return { error: jsonError("The upload form is invalid.", 400) };
  }
}

export async function POST(request: NextRequest) {
  if (!sameOrigin(request)) return jsonError("Cross-origin requests are not allowed.", 403);
  const idempotencyKey = request.headers.get("idempotency-key")?.trim() ?? "";
  if (!UUID.test(idempotencyKey)) return jsonError("The upload request is invalid.", 400);
  const parsed = await readForm(request);
  if ("error" in parsed && parsed.error) return parsed.error;
  const form = parsed.form;
  if (!form) return jsonError("The upload form is invalid.", 400);
  const conversationId = form.get("conversationId");
  const file = form.get("image");
  if (typeof conversationId !== "string" || !UUID.test(conversationId) || !(file instanceof File) || form.getAll("image").length !== 1) {
    return jsonError("Choose one JPEG, PNG or WebP image.", 400);
  }
  if (file.size < 1 || file.size > PHOTO_MAX_BYTES) return jsonError("Each image must be between 1 byte and 5 MB.", 413);

  const { supabase, user } = await requireVerifiedUser();
  if (!user) return jsonError("Please sign in with your verified account.", 401);
  const { data: mediaId, error: prepareError } = await supabase.rpc("joyheart_prepare_image_upload", {
    p_conversation_id: conversationId,
    p_idempotency_key: idempotencyKey,
  });
  if (prepareError || typeof mediaId !== "string" || !UUID.test(mediaId)) {
    const mapped = uploadFailureMessage(prepareError?.message ?? "");
    return jsonError(mapped.error, mapped.status);
  }

  let admin;
  try { admin = adminClient(); }
  catch { return jsonError("Image uploads are temporarily unavailable.", 503); }

  const { data: targetRows, error: targetError } = await admin.rpc("joyheart_media_upload_target", {
    p_media_id: mediaId,
    p_owner_id: user.id,
  });
  if (targetError) return jsonError("The image could not be uploaded.", 503);
  const target = Array.isArray(targetRows) ? targetRows[0] : null;
  if (!target?.storage_path) {
    const { data: pendingRows, error: pendingError } = await admin.rpc("joyheart_media_pending_resume", {
      p_media_id: mediaId,
      p_owner_id: user.id,
      p_conversation_id: conversationId,
    });
    const pending = Array.isArray(pendingRows) ? pendingRows[0] : null;
    if (pendingError || !pending?.storage_path || !pending.thumb_path || pending.storage_bucket !== CONVERSATION_MEDIA_BUCKET) {
      return jsonError("The image could not be uploaded.", 503);
    }
    if (String(pending.storage_path) === String(pending.thumb_path)) return jsonError("The image could not be uploaded.", 503);
    const storedImage = await readStoredObject(admin, CONVERSATION_MEDIA_BUCKET, String(pending.storage_path));
    const storedThumb = await readStoredObject(admin, CONVERSATION_MEDIA_BUCKET, String(pending.thumb_path));
    const width = Number(pending.width);
    const height = Number(pending.height);
    const confirmed = storedImage
      && storedThumb
      && storedImage.byteLength === Number(pending.byte_size)
      && await sha256Hex(storedImage) === String(pending.sha256_hex)
      && Number.isInteger(width) && width >= 1 && width <= 8192
      && Number.isInteger(height) && height >= 1 && height <= 8192;
    if (!confirmed) return jsonError("The image could not be uploaded.", 503);
    return NextResponse.json({ id: mediaId, width, height }, { status: 200, headers: { "Cache-Control": "no-store" } });
  }
  if (!target.thumb_path || target.storage_bucket !== CONVERSATION_MEDIA_BUCKET) {
    return jsonError("The image could not be uploaded.", 503);
  }
  const imagePath = String(target.storage_path);
  const thumbPath = String(target.thumb_path);
  if (imagePath === thumbPath || !imagePath.endsWith(".webp") || !thumbPath.endsWith(".thumb.webp")) {
    return jsonError("The image could not be uploaded.", 503);
  }

  let stored = false;
  const fail = async (code: string) => {
    await admin.rpc("joyheart_fail_image_upload", { p_media_id: mediaId, p_owner_id: user.id, p_code: code });
    if (stored) await admin.storage.from(CONVERSATION_MEDIA_BUCKET).remove([imagePath, thumbPath]);
  };

  try {
    const prepared = await storeConversationImage(await file.arrayBuffer(), file.type || "");
    const imageUpload = await admin.storage.from(CONVERSATION_MEDIA_BUCKET).upload(imagePath, prepared.image.bytes, {
      contentType: "image/webp", cacheControl: "0", upsert: false,
    });
    if (imageUpload.error) {
      await fail("STORE_FAILED");
      return jsonError("The image could not be uploaded.", 503);
    }
    stored = true;
    const thumbUpload = await admin.storage.from(CONVERSATION_MEDIA_BUCKET).upload(thumbPath, prepared.thumb.bytes, {
      contentType: "image/webp", cacheControl: "0", upsert: false,
    });
    if (thumbUpload.error) {
      await fail("THUMB_FAILED");
      return jsonError("The image could not be uploaded.", 503);
    }
    const storedImage = await readStoredObject(admin, CONVERSATION_MEDIA_BUCKET, imagePath);
    const storedThumb = await readStoredObject(admin, CONVERSATION_MEDIA_BUCKET, thumbPath);
    if (!storedImage || !storedThumb || await sha256Hex(storedImage) !== prepared.image.sha256Hex) {
      await fail("READBACK_FAILED");
      return jsonError("The image could not be uploaded.", 503);
    }
    const { error: completeError } = await admin.rpc("joyheart_complete_image_upload", {
      p_media_id: mediaId,
      p_owner_id: user.id,
      p_byte_size: storedImage.byteLength,
      p_width: prepared.image.width,
      p_height: prepared.image.height,
      p_sha256_hex: prepared.image.sha256Hex,
    });
    if (completeError) {
      await fail(completeError.message.includes("HASH_MISMATCH") ? "HASH_MISMATCH" : "COMPLETE_FAILED");
      return jsonError("The image could not be uploaded.", 503);
    }
    return NextResponse.json({
      id: mediaId,
      width: prepared.image.width,
      height: prepared.image.height,
    }, { status: 201, headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    const failureCode = classifyPhotoUploadFailure(error);
    const invalid = failureCode === "INVALID_IMAGE";
    // Keep diagnostics useful without logging user identifiers, filenames or image data.
    console.error("JoyHeart conversation image processing failed", {
      stage: error instanceof PhotoValidationError ? error.stage : "unexpected",
      errorName: error instanceof Error ? error.name : typeof error,
      failureCode,
    });
    await fail(failureCode);
    return NextResponse.json({ error: invalid ? "Please choose a valid JPEG, PNG or WebP image within the 5 MB limit." : "Image processing is temporarily unavailable. Please try again.", code: failureCode, stage: error instanceof PhotoValidationError ? error.stage : "unexpected" }, { status: invalid ? 400 : 503, headers: { "Cache-Control": "no-store" } });
  }
}
