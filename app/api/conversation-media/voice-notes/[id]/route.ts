import { NextRequest } from "next/server";
import {
  VOICE_NOTE_BUCKET, VOICE_NOTE_UUID, requireVoiceUser, voiceAdmin, voiceJsonError,
  voiceResponse, voiceSameOrigin,
} from "@/app/lib/messaging/voice-note-server";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  // Audio elements may omit Origin on a same-origin GET. In that case require
  // Fetch Metadata to explicitly identify a same-origin request. If Origin is
  // present it must match exactly, and any cross-site Fetch Metadata is denied.
  const origin = request.headers.get("origin");
  const fetchSite = request.headers.get("sec-fetch-site");
  const hasSameOriginSignal = origin === request.nextUrl.origin || fetchSite === "same-origin";
  if ((origin !== null && origin !== request.nextUrl.origin)
      || (fetchSite !== null && fetchSite !== "same-origin")
      || !hasSameOriginSignal) {
    return new Response(null, { status: 404, headers: { "Cache-Control": "no-store" } });
  }
  const { id } = await context.params;
  if (!VOICE_NOTE_UUID.test(id)) return new Response(null, { status: 404, headers: { "Cache-Control": "no-store" } });
  let session: Awaited<ReturnType<typeof requireVoiceUser>>;
  try { session = await requireVoiceUser(); }
  catch { return voiceJsonError("Please sign in again.", 401); }
  const { supabase, user } = session;
  if (!user) return new Response(null, { status: 404, headers: { "Cache-Control": "no-store" } });
  try {
    const { data: rows, error } = await supabase.rpc("joyheart_authorize_voice_note", { p_voice_note_id: id });
    const access = Array.isArray(rows) ? rows[0] : rows;
    if (error || !access?.object_path || !access?.mime_type) return new Response(null, { status: 404, headers: { "Cache-Control": "no-store" } });
    const admin = voiceAdmin();
    const { data, error: downloadError } = await admin.storage.from(VOICE_NOTE_BUCKET).download(String(access.object_path));
    if (downloadError || !data) return new Response(null, { status: 404, headers: { "Cache-Control": "no-store" } });
    const bytes = await data.arrayBuffer();
    if (bytes.byteLength < 1 || bytes.byteLength > 10 * 1024 * 1024) return new Response(null, { status: 404, headers: { "Cache-Control": "no-store" } });
    return voiceResponse(bytes, String(access.mime_type));
  } catch {
    return voiceJsonError("Voice notes are temporarily unavailable.", 503);
  }
}

export async function DELETE(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  if (!voiceSameOrigin(request)) return voiceJsonError("Cross-origin requests are not allowed.", 403);
  const { id } = await context.params;
  if (!VOICE_NOTE_UUID.test(id)) return voiceJsonError("Voice note not found.", 404);
  let session: Awaited<ReturnType<typeof requireVoiceUser>>;
  try { session = await requireVoiceUser(); }
  catch { return voiceJsonError("Please sign in again.", 401); }
  const { supabase, user } = session;
  if (!user) return voiceJsonError("Please sign in again.", 401);
  let objectPath: string;
  try {
    const { data: rows, error: locationError } = await supabase.rpc("joyheart_authorize_voice_note_delete", { p_voice_note_id: id });
    const location = Array.isArray(rows) ? rows[0] : rows;
    if (locationError || !location?.object_path) return voiceJsonError("Voice note not found.", 404);
    objectPath = String(location.object_path);
    const { error: deleteError } = await supabase.rpc("joyheart_delete_voice_note", { p_voice_note_id: id });
    if (deleteError) return voiceJsonError("The voice note could not be removed.", 409);
  } catch {
    return voiceJsonError("The voice note could not be removed right now.", 503);
  }
  try {
    const admin = voiceAdmin();
    await admin.storage.from(VOICE_NOTE_BUCKET).remove([objectPath]);
  } catch {
    // Metadata is already hidden; orphan cleanup can safely be retried by a maintenance task.
  }
  return Response.json({ ok: true }, { headers: { "Cache-Control": "no-store" } });
}
