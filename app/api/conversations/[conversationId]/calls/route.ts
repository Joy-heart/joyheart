import { NextRequest } from "next/server";
import { areCommunicationCallsAvailable } from "@/app/lib/messaging/communication-call-availability";
import { requireVoiceUser, voiceAdmin, voiceJsonError, voiceReadJsonBody, voiceSameOrigin } from "@/app/lib/messaging/voice-note-server";

export const dynamic = "force-dynamic";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{12}$/i;
const HEADERS = { "Cache-Control": "private, no-store", "Referrer-Policy": "no-referrer", "X-Content-Type-Options": "nosniff" };

export async function POST(request: NextRequest, context: { params: Promise<{ conversationId: string }> }) {
  if (!voiceSameOrigin(request)) return voiceJsonError("Cross-origin requests are not allowed.", 403);
  if (!areCommunicationCallsAvailable()) return voiceJsonError("Live calls are not available yet.", 503);

  let auth: Awaited<ReturnType<typeof requireVoiceUser>>;
  try { auth = await requireVoiceUser(); } catch { return voiceJsonError("Please sign in again.", 401); }
  const { user } = auth;
  if (!user) return voiceJsonError("Please sign in with your verified account.", 401);

  const { conversationId } = await context.params;
  if (!UUID.test(conversationId)) return voiceJsonError("Conversation not found.", 404);

  const parsedBody = await voiceReadJsonBody(request);
  if (!parsedBody.ok) return voiceJsonError(parsedBody.status === 413 ? "Request body is too large." : "Invalid request body.", parsedBody.status);
  const body = parsedBody.value;
  if (!body || typeof body !== "object" || !("callType" in body)
      || (body.callType !== "audio" && body.callType !== "video")) {
    return voiceJsonError("Choose audio or video.", 400);
  }

  try {
    const admin = voiceAdmin();
    const { data, error } = await admin.rpc("joyheart_server_create_call_session", {
      p_conversation_id: conversationId,
      p_actor_id: user.id,
      p_call_type: body.callType,
    });
    const session = Array.isArray(data) ? data[0] : data;
    if (error?.code === "P0001") return voiceJsonError("Too many call attempts. Please wait a few minutes.", 429);
    if (error || !session || typeof session.id !== "string" || !UUID.test(session.id)) {
      return voiceJsonError("A call invitation could not be created. Check that this conversation is still available and try again.", 409);
    }
    return Response.json({ ok: true, call: session }, { status: 201, headers: HEADERS });
  } catch {
    return voiceJsonError("Live calls are temporarily unavailable.", 503);
  }
}

export async function GET(request: NextRequest, context: { params: Promise<{ conversationId: string }> }) {
  const origin = request.headers.get("origin");
  const fetchSite = request.headers.get("sec-fetch-site");
  if ((origin !== null && origin !== request.nextUrl.origin)
      || (fetchSite !== null && fetchSite !== "same-origin")
      || (origin === null && fetchSite !== "same-origin")) {
    return voiceJsonError("Cross-origin requests are not allowed.", 403);
  }
  if (!areCommunicationCallsAvailable()) return voiceJsonError("Live calls are not available yet.", 503);
  let auth: Awaited<ReturnType<typeof requireVoiceUser>>;
  try { auth = await requireVoiceUser(); } catch { return voiceJsonError("Please sign in again.", 401); }
  if (!auth.user) return voiceJsonError("Please sign in with your verified account.", 401);
  const { conversationId } = await context.params;
  if (!UUID.test(conversationId)) return voiceJsonError("Conversation not found.", 404);
  try {
    const admin = voiceAdmin();
    const { data, error } = await admin.rpc("joyheart_server_discover_call_session", {
      p_conversation_id: conversationId,
      p_actor_id: auth.user.id,
    });
    if (error) return error.code === "42501"
      ? voiceJsonError("This conversation is no longer available for calls.", 404)
      : voiceJsonError("Call status is temporarily unavailable.", 503);
    const call = Array.isArray(data) ? data[0] : data;
    if (!call) return Response.json({ ok: true, call: null }, { headers: HEADERS });
    // Do not keep displaying an unanswered invitation after its server-side
    // 60-second expiry window. The create-call RPC marks it missed before
    // allowing a subsequent invitation.
    if (call.status === "ringing") {
      const createdAt = Date.parse(call.created_at);
      if (!Number.isFinite(createdAt) || Date.now() - createdAt >= 60_000) {
        const { error: expireError } = await admin.rpc("joyheart_server_expire_call_session", {
          p_session_id: call.id,
        });
        if (expireError) return voiceJsonError("Missed-call status is temporarily unavailable.", 503);
        return Response.json({ ok: true, call: null }, { headers: HEADERS });
      }
    }
    if (call.status === "active") {
      const lastHeartbeat = Date.parse(call.updated_at);
      if (!Number.isFinite(lastHeartbeat) || Date.now() - lastHeartbeat >= 120_000) {
        return Response.json({ ok: true, call: null }, { headers: HEADERS });
      }
    }
    return Response.json({ ok: true, call }, { headers: HEADERS });
  } catch {
    return voiceJsonError("Call status is temporarily unavailable.", 503);
  }
}
