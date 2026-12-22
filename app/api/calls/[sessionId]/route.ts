import { NextRequest } from "next/server";
import { areCommunicationCallsAvailable } from "@/app/lib/messaging/communication-call-availability";
import { requireVoiceUser, voiceAdmin, voiceJsonError, voiceSameOrigin } from "@/app/lib/messaging/voice-note-server";

export const dynamic = "force-dynamic";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{12}$/i;
const HEADERS = { "Cache-Control": "private, no-store", "Referrer-Policy": "no-referrer", "X-Content-Type-Options": "nosniff" };

export async function PATCH(request: NextRequest, context: { params: Promise<{ sessionId: string }> }) {
  if (!voiceSameOrigin(request)) return voiceJsonError("Cross-origin requests are not allowed.", 403);
  if (!areCommunicationCallsAvailable()) return voiceJsonError("Live calls are not available yet.", 503);
  let auth: Awaited<ReturnType<typeof requireVoiceUser>>;
  try { auth = await requireVoiceUser(); } catch { return voiceJsonError("Please sign in again.", 401); }
  const { user } = auth;
  if (!user) return voiceJsonError("Please sign in with your verified account.", 401);

  const { sessionId } = await context.params;
  if (!UUID.test(sessionId)) return voiceJsonError("Call not found.", 404);
  let body: unknown;
  try { body = await request.json(); } catch { return voiceJsonError("Invalid request body.", 400); }
  if (!body || typeof body !== "object" || !("status" in body)
      || !["active", "rejected", "ended", "missed"].includes(String(body.status))) {
    return voiceJsonError("Choose a valid call action.", 400);
  }

  try {
    const admin = voiceAdmin();
    const { data, error } = await admin.rpc("joyheart_server_transition_call_session", {
      p_session_id: sessionId,
      p_actor_id: user.id,
      p_status: body.status,
    });
    const session = Array.isArray(data) ? data[0] : data;
    if (error || !session) return voiceJsonError("This call action is not available.", 409);
    return Response.json({ ok: true, call: session }, { headers: HEADERS });
  } catch {
    return voiceJsonError("The call could not be updated right now.", 503);
  }
}
