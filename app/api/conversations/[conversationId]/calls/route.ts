import { NextRequest } from "next/server";
import { areCommunicationCallsAvailable } from "@/app/lib/messaging/communication-call-availability";
import { requireVoiceUser, voiceAdmin, voiceJsonError, voiceReadJsonBody, voiceSameOrigin } from "@/app/lib/messaging/voice-note-server";

export const dynamic = "force-dynamic";
// UUID layout: 8-4-4-4-12 hexadecimal characters. The variant nibble
// belongs to the fourth group, not the final 12-character group.
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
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
    if (error) {
      // Keep database details server-side. Never log tokens, request bodies, or member IDs.
      console.error("[JoyHeart calls] create invitation RPC failed", {
        rpc: "joyheart_server_create_call_session",
        httpStatus: 409,
        code: error.code ?? "UNKNOWN",
      });
      if (error.code === "P0001") return voiceJsonError("Too many call attempts. Please wait a few minutes.", 429);
      return voiceJsonError("The call invitation could not be created (database " + (error.code ?? "error") + "). Please try again.", 409);
    }
    if (!session || typeof session.id !== "string" || !UUID.test(session.id)) {
      console.error("[JoyHeart calls] create invitation RPC returned no valid session", {
        rpc: "joyheart_server_create_call_session",
        httpStatus: 502,
        returnedRow: Boolean(session),
      });
      return voiceJsonError("The call service did not return a valid invitation. Please try again.", 502);
    }
    return Response.json({ ok: true, call: session }, { status: 201, headers: HEADERS });
  } catch (error) {
    console.error("[JoyHeart calls] create invitation handler threw", {
      httpStatus: 503,
    });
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
    if (error) {
      console.error("[JoyHeart calls] discover call RPC failed", {
        rpc: "joyheart_server_discover_call_session",
        httpStatus: error.code === "42501" ? 404 : 503,
        code: error.code ?? "UNKNOWN",
      });
      return error.code === "42501"
        ? voiceJsonError("This conversation is no longer available for calls.", 404)
        : voiceJsonError("Call status is temporarily unavailable (database " + (error.code ?? "error") + ").", 503);
    }
    const call = Array.isArray(data) ? data[0] : data;
    if (!call) return Response.json({ ok: true, call: null }, { headers: HEADERS });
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
        // Discovery can hide a stale call only after the database has made the
        // terminal transition. Otherwise the stale active row can block a new call.
        const { data: ended, error: endError } = await admin.rpc("joyheart_server_transition_call_session", {
          p_session_id: call.id,
          p_actor_id: auth.user.id,
          p_status: "ended",
        });
        const endedSession = Array.isArray(ended) ? ended[0] : ended;
        if (endError || !endedSession || endedSession.status !== "ended") {
          return voiceJsonError("Stale-call cleanup is temporarily unavailable. Please retry.", 503);
        }
        return Response.json({ ok: true, call: null }, { headers: HEADERS });
      }
    }
    return Response.json({ ok: true, call }, { headers: HEADERS });
  } catch (error) {
    console.error("[JoyHeart calls] discover call handler threw", {
      httpStatus: 503,
    });
    return voiceJsonError("Call status is temporarily unavailable.", 503);
  }
}
