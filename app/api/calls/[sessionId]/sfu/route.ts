import { NextRequest } from "next/server";
import { areCommunicationCallsAvailable } from "@/app/lib/messaging/communication-call-availability";
import { cloudflareSfuRequest } from "@/app/lib/messaging/cloudflare-realtime-server";
import { requireVoiceUser, voiceAdmin, voiceJsonError, voiceReadJsonBody, voiceSameOrigin } from "@/app/lib/messaging/voice-note-server";

export const dynamic = "force-dynamic";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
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

  const parsedBody = await voiceReadJsonBody(request);
  if (!parsedBody.ok) return voiceJsonError(parsedBody.status === 413 ? "Request body is too large." : "Invalid request body.", parsedBody.status);
  const requestBody = parsedBody.value as Record<string, unknown>;
  if (!requestBody || typeof requestBody !== "object" || Array.isArray(requestBody)) {
    return voiceJsonError("Invalid media retry request.", 400);
  }
  const replaceExisting = requestBody.replaceExisting === true;
  const expectedProviderSessionId = requestBody.expectedProviderSessionId;
  if (replaceExisting && (typeof expectedProviderSessionId !== "string"
      || expectedProviderSessionId.length < 1 || expectedProviderSessionId.length > 256)) {
    return voiceJsonError("The previous media attempt could not be verified. End the call and start again.", 400);
  }
  if (!replaceExisting && expectedProviderSessionId !== undefined) {
    return voiceJsonError("Invalid media retry request.", 400);
  }

  let diagnosticStage = "authorize_call";
  const startedAt = Date.now();
  try {
    const authorized = await authorizedSession(sessionId, auth.user.id);
    if (!authorized) {
      console.warn("[JoyHeart calls] SFU setup stopped", { stage: diagnosticStage, reason: "authorization_denied", elapsedMs: Date.now() - startedAt });
      return voiceJsonError("This call is not available.", 404);
    }

    diagnosticStage = "reserve_participant";
    const { data: claimData, error: claimError } = await authorized.admin.rpc("joyheart_server_claim_sfu_session", {
      p_call_session_id: sessionId,
      p_actor_id: auth.user.id,
      p_replace_existing: replaceExisting,
      p_expected_provider_session_id: replaceExisting ? expectedProviderSessionId : null,
    });
    if (claimError) {
      console.error("[JoyHeart calls] SFU reservation RPC failed", {
        stage: diagnosticStage,
        code: claimError.code ?? "UNKNOWN",
        elapsedMs: Date.now() - startedAt,
      });
      return voiceJsonError("The call media session could not be reserved.", 409);
    }
    const claim = Array.isArray(claimData) ? claimData[0] : claimData;
    if (claim?.claim_state === "ready" && claim.own_provider_session_id) {
      console.info("[JoyHeart calls] SFU participant already registered", { stage: diagnosticStage, elapsedMs: Date.now() - startedAt });
      // A Cloudflare SFU session belongs to one PeerConnection. Never hand the
      // same provider session to a second browser tab or device.
      return voiceJsonError("This call already has a media connection in another tab or device.", 409);
    }
    if (claim?.claim_state === "stale_attempt") {
      return voiceJsonError("This media attempt was replaced elsewhere. Close the other call window and retry from this device.", 409);
    }
    if (claim?.claim_state !== "claimed" || !claim.claim_token) {
      console.warn("[JoyHeart calls] SFU reservation not acquired", {
        stage: diagnosticStage,
        claimState: typeof claim?.claim_state === "string" ? claim.claim_state : "missing",
        elapsedMs: Date.now() - startedAt,
      });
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
    diagnosticStage = "cloudflare_session_create";
    console.info("[JoyHeart calls] SFU provider request started", { stage: diagnosticStage, elapsedMs: Date.now() - startedAt });
    try {
      created = await cloudflareSfuRequest<{ sessionId?: string }>("/sessions/new", {
        method: "POST",
      });
    } catch (error) {
      // Keep the lease rather than risk allocating a duplicate: Cloudflare may
      // have allocated a session before the response was lost. Never log IDs or credentials.
      console.error("[JoyHeart calls] Cloudflare SFU session creation failed", {
        stage: diagnosticStage,
        errorName: error instanceof Error ? error.name : "UnknownError",
        elapsedMs: Date.now() - startedAt,
      });
      return voiceJsonError("The call media session could not be confirmed. Please retry after a short wait.", 502);
    }
    if (!created.sessionId || typeof created.sessionId !== "string" || created.sessionId.length > 256) {
      console.error("[JoyHeart calls] Cloudflare SFU returned an invalid session response", {
        stage: diagnosticStage,
        responseHasSessionId: Boolean(created.sessionId),
        responseSessionIdType: typeof created.sessionId,
        elapsedMs: Date.now() - startedAt,
      });
      // The provider may have allocated a session but returned an unusable
      // response. Keep the lease until expiry to avoid a duplicate allocation.
      return voiceJsonError("The call media session could not be confirmed. Please retry after a short wait.", 502);
    }

    diagnosticStage = "register_participant";
    const { data, error } = await authorized.admin.rpc("joyheart_server_finalize_sfu_session", {
      p_call_session_id: sessionId,
      p_actor_id: auth.user.id,
      p_claim_token: claim.claim_token,
      p_provider_session_id: created.sessionId,
      p_expected_provider_session_id: replaceExisting ? expectedProviderSessionId : null,
    });
    if (error) {
      // Keep the lease until expiry: the provider session may already exist,
      // so immediate release could allow a retry to allocate a duplicate.
      console.error("[JoyHeart calls] SFU session registration RPC failed", {
        stage: diagnosticStage,
        code: error.code ?? "UNKNOWN",
        elapsedMs: Date.now() - startedAt,
      });
      return voiceJsonError("The call media session could not be registered. Please retry after a short wait.", 409);
    }
    const registered = Array.isArray(data) ? data[0] : data;
    if (!registered?.own_provider_session_id) {
      console.error("[JoyHeart calls] SFU registration returned no participant row", {
        stage: "confirm_registration",
        returnedRow: Boolean(registered),
        elapsedMs: Date.now() - startedAt,
      });
      return voiceJsonError("The registered media session could not be confirmed.", 502);
    }
    console.info("[JoyHeart calls] SFU participant registered", {
      stage: "complete",
      elapsedMs: Date.now() - startedAt,
    });
    return Response.json({ ok: true, sessionId: registered.own_provider_session_id }, { status: 201, headers: HEADERS });
  } catch (error) {
    console.error("[JoyHeart calls] SFU session creation handler failed", {
      stage: diagnosticStage,
      errorName: error instanceof Error ? error.name : "UnknownError",
      elapsedMs: Date.now() - startedAt,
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
      });
      return voiceJsonError("The other member's media session is unavailable.", 409);
    }
    const peer = Array.isArray(data) ? data[0] : data;
    const { data: versionRows, error: versionError } = await authorized.admin.rpc("joyheart_server_get_sfu_peer_session_version", {
      p_call_session_id: sessionId, p_actor_id: auth.user.id,
    });
    if (versionError) {
      console.error("[JoyHeart calls] SFU peer version lookup failed", { stage: "peer_version", code: versionError.code ?? "UNKNOWN" });
      return voiceJsonError("The other member's media session could not be checked.", 409);
    }
    const version = Array.isArray(versionRows) ? versionRows[0] : versionRows;
    const peerSessionVersion = typeof version?.peer_session_updated_at === "string" ? version.peer_session_updated_at : null;
    const peerSessionId = peer?.peer_provider_session_id ? String(peer.peer_provider_session_id) : null;
    if (!peerSessionId) return Response.json({ ok: true, availableTracks: [], peerSessionVersion }, { headers: HEADERS });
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
    return Response.json({ ok: true, availableTracks: [...new Set(availableTracks)], peerSessionVersion }, { headers: HEADERS });
  } catch {
    return voiceJsonError("Call media is temporarily unavailable.", 503);
  }
}
