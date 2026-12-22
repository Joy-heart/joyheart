import { NextRequest } from "next/server";
import { areCommunicationCallsAvailable } from "@/app/lib/messaging/communication-call-availability";
import { cloudflareSfuRequest } from "@/app/lib/messaging/cloudflare-realtime-server";
import { requireVoiceUser, voiceAdmin, voiceJsonError, voiceSameOrigin } from "@/app/lib/messaging/voice-note-server";

export const dynamic = "force-dynamic";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{12}$/i;
const HEADERS = { "Cache-Control": "private, no-store", "Referrer-Policy": "no-referrer", "X-Content-Type-Options": "nosniff" };

async function authorizedSession(sessionId: string, actorId: string) {
  const admin = voiceAdmin();
  const { data, error } = await admin.rpc("joyheart_server_authorize_call_session", {
    p_session_id: sessionId, p_actor_id: actorId,
  });
  const row = Array.isArray(data) ? data[0] : data;
  if (error || !row) return null;
  return { admin, row };
}

export async function POST(request: NextRequest, context: { params: Promise<{ sessionId: string }> }) {
  if (!voiceSameOrigin(request)) return voiceJsonError("Cross-origin requests are not allowed.", 403);
  if (!areCommunicationCallsAvailable()) return voiceJsonError("Live calls are not available yet.", 503);
  let auth: Awaited<ReturnType<typeof requireVoiceUser>>;
  try { auth = await requireVoiceUser(); } catch { return voiceJsonError("Please sign in again.", 401); }
  if (!auth.user) return voiceJsonError("Please sign in with your verified account.", 401);
  const { sessionId } = await context.params;
  if (!UUID.test(sessionId)) return voiceJsonError("Call not found.", 404);

  try {
    const authorized = await authorizedSession(sessionId, auth.user.id);
    if (!authorized) return voiceJsonError("This call is not available.", 404);

    const created = await cloudflareSfuRequest<{ sessionId?: string }>("/sessions/new", {
      method: "POST", body: JSON.stringify({}),
    });
    if (!created.sessionId || typeof created.sessionId !== "string" || created.sessionId.length > 256) {
      return voiceJsonError("The call media session could not be created.", 502);
    }

    const { data, error } = await authorized.admin.rpc("joyheart_server_register_sfu_session", {
      p_call_session_id: sessionId,
      p_actor_id: auth.user.id,
      p_provider_session_id: created.sessionId,
    });
    if (error) {
      // Best-effort provider cleanup. Never return a provider locator after app authorization fails.
      try { await cloudflareSfuRequest("/sessions/" + encodeURIComponent(created.sessionId) + "/close", { method: "PUT", body: JSON.stringify({}) }); } catch { /* provider cleanup is best effort */ }
      return voiceJsonError("The call media session could not be registered.", 409);
    }
    const peer = Array.isArray(data) ? data[0] : data;
    return Response.json({ ok: true, sessionId: created.sessionId, peerSessionId: peer?.peer_provider_session_id ?? null }, { status: 201, headers: HEADERS });
  } catch {
    return voiceJsonError("Call media is temporarily unavailable.", 503);
  }
}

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
  if (!auth.user) return voiceJsonError("Please sign in with your verified account.", 401);
  const { sessionId } = await context.params;
  if (!UUID.test(sessionId)) return voiceJsonError("Call not found.", 404);
  try {
    const authorized = await authorizedSession(sessionId, auth.user.id);
    if (!authorized) return voiceJsonError("This call is not available.", 404);
    const { data, error } = await authorized.admin.rpc("joyheart_server_get_sfu_peer_session", {
      p_call_session_id: sessionId, p_actor_id: auth.user.id,
    });
    if (error) return voiceJsonError("The other member's media session is unavailable.", 409);
    const peer = Array.isArray(data) ? data[0] : data;
    return Response.json({ ok: true, peerSessionId: peer?.peer_provider_session_id ?? null }, { headers: HEADERS });
  } catch {
    return voiceJsonError("Call media is temporarily unavailable.", 503);
  }
}
