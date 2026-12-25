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

    const { data: claimData, error: claimError } = await authorized.admin.rpc("joyheart_server_claim_sfu_session", {
      p_call_session_id: sessionId,
      p_actor_id: auth.user.id,
    });
    if (claimError) {
      console.error("[JoyHeart calls] SFU reservation RPC failed", {
        stage: "reserve",
        code: claimError.code ?? "UNKNOWN",
        message: claimError.message ?? "No database error message",
      });
      return voiceJsonError("The call media session could not be reserved.", 409);
    }
    const claim = Array.isArray(claimData) ? claimData[0] : claimData;
    if (claim?.claim_state === "ready" && claim.own_provider_session_id) {
      // A Cloudflare SFU session belongs to one PeerConnection. Never hand the
      // same provider session to a second browser tab or device.
      return voiceJsonError("This call already has a media connection in another tab or device.", 409);
    }
    if (claim?.claim_state !== "claimed" || !claim.claim_token) {
      return voiceJsonError("Another tab is preparing your call media. Please retry shortly.", 409);
    }

    const releaseClaim = async () => {
      await authorized.admin.rpc("joyheart_server_release_sfu_session_claim", {
        p_call_session_id: sessionId,
        p_actor_id: auth.user.id,
        p_claim_token: claim.claim_token,
      }).catch(() => null);
    };
    let created: { sessionId?: string };
    try {
      created = await cloudflareSfuRequest<{ sessionId?: string }>("/sessions/new", {
        method: "POST",
      });
    } catch (error) {
      // Keep the lease rather than risk allocating a duplicate: Cloudflare may
      // have allocated a session before the response was lost. Never log IDs or credentials.
      console.error("[JoyHeart calls] Cloudflare SFU session creation failed", {
        stage: "provider_create",
        message: error instanceof Error ? error.message : "Unknown provider error",
      });
      return voiceJsonError("The call media session could not be confirmed. Please retry after a short wait.", 502);
    }
    if (!created.sessionId || typeof created.sessionId !== "string" || created.sessionId.length > 256) {
      // The provider may have allocated a session but returned an unusable
      // response. Keep the lease until expiry to avoid a duplicate allocation.
      return voiceJsonError("The call media session could not be confirmed. Please retry after a short wait.", 502);
    }

    const { data, error } = await authorized.admin.rpc("joyheart_server_finalize_sfu_session", {
      p_call_session_id: sessionId,
      p_actor_id: auth.user.id,
      p_claim_token: claim.claim_token,
      p_provider_session_id: created.sessionId,
    });
    if (error) {
      // Keep the lease until expiry: the provider session may already exist,
      // so immediate release could allow a retry to allocate a duplicate.
      console.error("[JoyHeart calls] SFU session registration RPC failed", {
        stage: "register",
        httpStatus: 409,
        code: error.code ?? "UNKNOWN",
        message: error.message ?? "No database error message",
        details: error.details ?? null,
        hint: error.hint ?? null,
      });
      return voiceJsonError("The call media session could not be registered. Please retry after a short wait.", 409);
    }
    const registered = Array.isArray(data) ? data[0] : data;
    if (!registered?.own_provider_session_id) {
      console.error("[JoyHeart calls] SFU registration returned no participant row", {
        stage: "register_confirm",
        httpStatus: 502,
        returnedRow: Boolean(registered),
      });
      return voiceJsonError("The registered media session could not be confirmed.", 502);
    }
    return Response.json({ ok: true, sessionId: registered.own_provider_session_id }, { status: 201, headers: HEADERS });
  } catch (error) {
    console.error("[JoyHeart calls] SFU session creation handler failed", {
      stage: "handler",
      message: error instanceof Error ? error.message : "Unknown server error",
    });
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
    if (error) {
      console.error("[JoyHeart calls] SFU peer session lookup failed", {
        stage: "peer_lookup",
        httpStatus: 409,
        code: error.code ?? "UNKNOWN",
        message: error.message ?? "No database error message",
      });
      return voiceJsonError("The other member's media session is unavailable.", 409);
    }
    const peer = Array.isArray(data) ? data[0] : data;
    const peerSessionId = peer?.peer_provider_session_id ? String(peer.peer_provider_session_id) : null;
    if (!peerSessionId) return Response.json({ ok: true, availableTracks: [] }, { headers: HEADERS });
    const snapshot = await cloudflareSfuRequest<{ tracks?: Array<{ location?: unknown; status?: unknown; trackName?: unknown }> }>(
      "/sessions/" + encodeURIComponent(peerSessionId),
      { method: "GET" },
    );
    const availableTracks = Array.isArray(snapshot.tracks)
      ? snapshot.tracks
          .filter((track) => track && track.location === "local" && track.status === "active"
            && (track.trackName === "microphone" || track.trackName === "camera"))
          .map((track) => track.trackName as "microphone" | "camera")
      : [];
    return Response.json({ ok: true, availableTracks: [...new Set(availableTracks)] }, { headers: HEADERS });
  } catch {
    return voiceJsonError("Call media is temporarily unavailable.", 503);
  }
}
