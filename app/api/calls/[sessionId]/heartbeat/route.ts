import { NextRequest } from "next/server";
import { areCommunicationCallsAvailable } from "@/app/lib/messaging/communication-call-availability";
import { requireVoiceUser, voiceAdmin, voiceJsonError, voiceSameOrigin } from "@/app/lib/messaging/voice-note-server";

export const dynamic = "force-dynamic";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const HEADERS = { "Cache-Control": "private, no-store", "Referrer-Policy": "no-referrer", "X-Content-Type-Options": "nosniff" };

export async function POST(request: NextRequest, context: { params: Promise<{ sessionId: string }> }) {
  if (!voiceSameOrigin(request)) return voiceJsonError("Cross-origin requests are not allowed.", 403);
  if (!areCommunicationCallsAvailable()) return voiceJsonError("Live calls are not available yet.", 503);

  let auth: Awaited<ReturnType<typeof requireVoiceUser>>;
  try { auth = await requireVoiceUser(); } catch { return voiceJsonError("Please sign in again.", 401); }
  if (!auth.user) return voiceJsonError("Please sign in with your verified account.", 401);

  const { sessionId } = await context.params;
  if (!UUID.test(sessionId)) return voiceJsonError("Call not found.", 404);

  try {
    const admin = voiceAdmin();
    const { data, error } = await admin.rpc("joyheart_server_heartbeat_call_session", {
      p_session_id: sessionId,
      p_actor_id: auth.user.id,
    });
    if (error || data !== true) return voiceJsonError("This call is no longer active.", 404);
    return Response.json({ ok: true }, { headers: HEADERS });
  } catch {
    return voiceJsonError("The call connection could not be refreshed.", 503);
  }
}
