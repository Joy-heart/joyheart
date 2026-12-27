import { NextRequest } from "next/server";
import { areCommunicationCallsAvailable } from "@/app/lib/messaging/communication-call-availability";
import { createTurnIceServers } from "@/app/lib/messaging/cloudflare-realtime-server";
import { requireVoiceUser, voiceAdmin, voiceJsonError } from "@/app/lib/messaging/voice-note-server";

export const dynamic = "force-dynamic";
// Match the canonical UUID layout: 8-4-4-4-12 hexadecimal characters.
// The variant group contains exactly four characters before the final hyphen.
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{2}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const HEADERS = { "Cache-Control": "private, no-store", "Referrer-Policy": "no-referrer", "X-Content-Type-Options": "nosniff" };

export async function GET(request: NextRequest, context: { params: Promise<{ sessionId: string }> }) {
  const origin = request.headers.get("origin");
  const fetchSite = request.headers.get("sec-fetch-site");
  const sameOriginSignal = origin === request.nextUrl.origin || fetchSite === "same-origin";
  if ((origin !== null && origin !== request.nextUrl.origin)
      || (fetchSite !== null && fetchSite !== "same-origin")
      || !sameOriginSignal) return voiceJsonError("Cross-origin requests are not allowed.", 403);
  if (!areCommunicationCallsAvailable()) return voiceJsonError("Live calls are not available yet.", 503);
  let auth: Awaited<ReturnType<typeof requireVoiceUser>>;
  try { auth = await requireVoiceUser(); } catch { return voiceJsonError("Please sign in again.", 401); }
  const { user } = auth;
  if (!user) return voiceJsonError("Please sign in with your verified account.", 401);

  const { sessionId } = await context.params;
  if (!UUID.test(sessionId)) return voiceJsonError("Call not found.", 404);
  try {
    const admin = voiceAdmin();
    const { data, error } = await admin.rpc("joyheart_server_authorize_call_session", {
      p_session_id: sessionId,
      p_actor_id: user.id,
    });
    const session = Array.isArray(data) ? data[0] : data;
    if (error || !session) return voiceJsonError("This call is not available.", 404);
    const credentials = await createTurnIceServers();
    return Response.json({ ok: true, iceServers: credentials.iceServers }, { headers: HEADERS });
  } catch {
    return voiceJsonError("Call network credentials are temporarily unavailable.", 503);
  }
}
