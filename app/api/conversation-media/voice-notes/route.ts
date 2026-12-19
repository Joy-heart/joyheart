import { NextRequest, NextResponse } from "next/server";
import {
  VOICE_NOTE_BUCKET, VOICE_NOTE_MAX_BYTES, VOICE_NOTE_MAX_DURATION_MS, VOICE_NOTE_MIMES,
  VOICE_NOTE_UUID, requireVoiceUser, voiceAdmin, voiceJsonError, voiceSameOrigin,
} from "@/app/lib/messaging/voice-note-server";

export const dynamic = "force-dynamic";
const MAX_MULTIPART_BYTES = VOICE_NOTE_MAX_BYTES + 128 * 1024;

async function readBoundedForm(request: NextRequest) {
  const contentType = request.headers.get("content-type") || "";
  if (!/^multipart\\/form-data;\\s*boundary=/i.test(contentType)) return null;
  const declared = request.headers.get("content-length");
  if (declared !== null) {
    const size = Number(declared);
    if (!Number.isSafeInteger(size) || size < 0 || size > MAX_MULTIPART_BYTES) return null;
  }
  const reader = request.body?.getReader();
  if (!reader) return null;
  const chunks: Uint8Array[] = [];
  let total = 0;
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > MAX_MULTIPART_BYTES) { await reader.cancel(); return null; }
    chunks.push(value);
  }
  const body = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) { body.set(chunk, offset); offset += chunk.byteLength; }
  try { return await new Response(body, { headers: { "Content-Type": contentType } }).formData(); }
  catch { return null; }
}

function validAudioSignature(bytes: Uint8Array, mime: string) {
  if (mime === "audio/webm") return bytes.length >= 4 && bytes[0] === 0x1a && bytes[1] === 0x45 && bytes[2] === 0xdf && bytes[3] === 0xa3;
  if (mime === "audio/ogg") return bytes.length >= 4 && String.fromCharCode(...bytes.slice(0, 4)) === "OggS";
  if (mime === "audio/mp4") return bytes.length >= 12 && String.fromCharCode(...bytes.slice(4, 8)) === "ftyp";
  return false;
}

export async function POST(request: NextRequest) {
  if (!voiceSameOrigin(request)) return voiceJsonError("Cross-origin requests are not allowed.", 403);
  const { supabase, user } = await requireVoiceUser();
  if (!user) return voiceJsonError("Please sign in with your verified account.", 401);

  const contentType = request.headers.get("content-type") || "";
  if (!/^multipart\/form-data;\s*boundary=/i.test(contentType)) return voiceJsonError("Choose a supported voice note.", 400);
  const length = Number(request.headers.get("content-length") || 0);
  if (length > VOICE_NOTE_MAX_BYTES + 64 * 1024) return voiceJsonError("Voice notes must be 10 MB or smaller.", 413);
  let form: FormData;
  try { form = await request.formData(); } catch { return voiceJsonError("The upload form is invalid.", 400); }
  const conversationId = form.get("conversationId");
  const file = form.get("audio");
  const durationMs = Number(form.get("durationMs"));
  if (typeof conversationId !== "string" || !VOICE_NOTE_UUID.test(conversationId)
      || !(file instanceof File) || form.getAll("audio").length !== 1) {
    return voiceJsonError("Choose one voice note and a valid conversation.", 400);
  }
  const mime = file.type.toLowerCase().split(";")[0].trim();
  if (!(VOICE_NOTE_MIMES as readonly string[]).includes(mime)) return voiceJsonError("Use WebM, MP4 or Ogg audio.", 415);
  if (file.size < 1 || file.size > VOICE_NOTE_MAX_BYTES) return voiceJsonError("Voice notes must be between 1 byte and 10 MB.", 413);
  // The duration is range-checked here; authoritative media-duration parsing is still required
  // before enabling this route in production (browser metadata is not trusted).
  if (!Number.isInteger(durationMs) || durationMs < 1 || durationMs > VOICE_NOTE_MAX_DURATION_MS) return voiceJsonError("Voice notes must be 2 minutes or shorter.", 400);
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (!validAudioSignature(bytes, mime)) return voiceJsonError("The audio file is invalid.", 415);

  const { data: prepared, error: prepareError } = await supabase.rpc("joyheart_prepare_voice_note_upload", {
    p_conversation_id: conversationId, p_mime_type: mime, p_byte_size: bytes.byteLength, p_duration_ms: durationMs,
  });
  const target = Array.isArray(prepared) ? prepared[0] : prepared;
  if (prepareError || !target?.id || !target?.object_path || !VOICE_NOTE_UUID.test(String(target.id))) {
    return voiceJsonError("This conversation is unavailable or the upload could not be prepared.", 403);
  }
  let admin;
  try { admin = voiceAdmin(); } catch { return voiceJsonError("Voice notes are temporarily unavailable.", 503); }
  const { error: uploadError } = await admin.storage.from(VOICE_NOTE_BUCKET).upload(String(target.object_path), bytes, {
    contentType: mime, cacheControl: "0", upsert: false,
  });
  if (uploadError) {
    await supabase.rpc("joyheart_abandon_voice_note_upload", { p_voice_note_id: target.id });
    return voiceJsonError("The voice note could not be uploaded.", 503);
  }
  const { error: completeError } = await supabase.rpc("joyheart_complete_voice_note_upload", { p_voice_note_id: target.id });
  if (completeError) {
    await admin.storage.from(VOICE_NOTE_BUCKET).remove([String(target.object_path)]);
    await supabase.rpc("joyheart_abandon_voice_note_upload", { p_voice_note_id: target.id });
    return voiceJsonError("The voice note could not be saved.", 503);
  }
  return NextResponse.json({ id: target.id }, { status: 201, headers: { "Cache-Control": "no-store" } });
}
