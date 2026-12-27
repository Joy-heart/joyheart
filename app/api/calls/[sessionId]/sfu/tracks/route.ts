import { NextRequest } from "next/server";
import { areCommunicationCallsAvailable } from "@/app/lib/messaging/communication-call-availability";
import { cloudflareSfuRequest } from "@/app/lib/messaging/cloudflare-realtime-server";
import { requireVoiceUser, voiceAdmin, voiceJsonError, voiceReadJsonBody, voiceSameOrigin } from "@/app/lib/messaging/voice-note-server";

export const dynamic = "force-dynamic";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const HEADERS = { "Cache-Control": "private, no-store", "Referrer-Policy": "no-referrer", "X-Content-Type-Options": "nosniff" };

function validDescription(value: unknown, type: "offer" | "answer") {
  return !!value && typeof value === "object"
    && "type" in value && value.type === type
    && "sdp" in value && typeof value.sdp === "string"
    && value.sdp.length > 0 && value.sdp.length <= 100_000;
}

async function claimMutation(admin: ReturnType<typeof voiceAdmin>, sessionId: string, actorId: string) {
  const { data, error } = await admin.rpc("joyheart_server_claim_sfu_mutation", {
    p_call_session_id: sessionId, p_actor_id: actorId,
  });
  const row = Array.isArray(data) ? data[0] : data;
  if (error || !row?.claimed || typeof row.mutation_token !== "string") return null;
  return row.mutation_token;
}

async function authorize(sessionId: string, actorId: string) {
  const admin = voiceAdmin();
  const { data, error } = await admin.rpc("joyheart_server_authorize_call_session", {
    p_session_id: sessionId, p_actor_id: actorId,
  });
  const call = Array.isArray(data) ? data[0] : data;
  if (error || !call) return null;
  const { data: ownRows, error: ownError } = await admin.rpc("joyheart_server_get_own_sfu_session", {
    p_call_session_id: sessionId, p_actor_id: actorId,
  });
  const own = Array.isArray(ownRows) ? ownRows[0] : ownRows;
  if (ownError || !own?.own_provider_session_id) return null;
  const { data: peerRows, error: peerError } = await admin.rpc("joyheart_server_get_sfu_peer_session", {
    p_call_session_id: sessionId, p_actor_id: actorId,
  });
  if (peerError) return null;
  const peer = Array.isArray(peerRows) ? peerRows[0] : peerRows;
  return { admin, ownSessionId: String(own.own_provider_session_id), peerSessionId: peer?.peer_provider_session_id ? String(peer.peer_provider_session_id) : null };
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
  const body = parsedBody.value;
  if (!body || typeof body !== "object" || !("action" in body)) return voiceJsonError("Invalid track request.", 400);
  const access = await authorize(sessionId, auth.user.id);
  if (!access) return voiceJsonError("This call media session is unavailable.", 404);

  let mutationToken: string | null = null;
  const releaseMutation = async () => {
    if (!mutationToken) return;
    const token = mutationToken;
    mutationToken = null;
    await access.admin.rpc("joyheart_server_release_sfu_mutation", {
      p_call_session_id: sessionId, p_actor_id: auth.user.id, p_mutation_token: token,
    }).catch(() => null);
  };

  try {
    if (body.action === "publish") {
      if (!("sessionDescription" in body) || !validDescription(body.sessionDescription, "offer")
          || !("tracks" in body) || !Array.isArray(body.tracks)
          || body.tracks.length < 1 || body.tracks.length > 2) {
        return voiceJsonError("A valid media offer and one or two tracks are required.", 400);
      }
      const tracks: Array<{ location: "local"; mid: string; trackName: string }> = [];
      const names = new Set<string>();
      for (const item of body.tracks) {
        if (!item || typeof item !== "object" || !("mid" in item) || typeof item.mid !== "string"
            || !/^[0-9]{1,3}$/.test(item.mid) || !("trackName" in item)
            || (item.trackName !== "microphone" && item.trackName !== "camera") || names.has(item.trackName)) {
          return voiceJsonError("Invalid media track description.", 400);
        }
        names.add(item.trackName);
        tracks.push({ location: "local", mid: item.mid, trackName: item.trackName });
      }
      mutationToken = await claimMutation(access.admin, sessionId, auth.user.id);
      if (!mutationToken) return voiceJsonError("Another media change is already running. Please wait and try again.", 409);
      const result = await cloudflareSfuRequest<Record<string, unknown>>(
        "/sessions/" + encodeURIComponent(access.ownSessionId) + "/tracks/new",
        { method: "POST", body: JSON.stringify({ sessionDescription: body.sessionDescription, tracks }) },
      );
      if (!validDescription(result.sessionDescription, "answer") || !Array.isArray(result.tracks) || result.tracks.length !== tracks.length || result.tracks.some((item) => !item || typeof item !== "object" || "errorCode" in item)) {
        await releaseMutation();
        return voiceJsonError("The media publication was not accepted by the call service.", 502);
      }
      // Keep the mutation lease until the browser has applied the SFU answer
      // and confirmed its PeerConnection is connected.
      return Response.json({ ok: true, ...result, mutationToken }, { headers: HEADERS });
    }

    if (body.action === "subscribe") {
      if (!access.peerSessionId || !("trackNames" in body) || !Array.isArray(body.trackNames)
          || body.trackNames.length < 1 || body.trackNames.length > 2
          || body.trackNames.some((name) => name !== "microphone" && name !== "camera")
          || new Set(body.trackNames).size !== body.trackNames.length) {
        return voiceJsonError("The other member has not published the requested media.", 409);
      }
      const tracks = body.trackNames.map((trackName: "microphone" | "camera") => ({
        location: "remote" as const, sessionId: access.peerSessionId, trackName,
      }));
      mutationToken = await claimMutation(access.admin, sessionId, auth.user.id);
      if (!mutationToken) return voiceJsonError("Another media change is already running. Please wait and try again.", 409);
      const result = await cloudflareSfuRequest<Record<string, unknown>>(
        "/sessions/" + encodeURIComponent(access.ownSessionId) + "/tracks/new",
        { method: "POST", body: JSON.stringify({ tracks }) },
      );
      if (!validDescription(result.sessionDescription, "offer") || result.requiresImmediateRenegotiation !== true || !Array.isArray(result.tracks) || result.tracks.length !== tracks.length || result.tracks.some((item) => !item || typeof item !== "object" || "errorCode" in item)) {
        await releaseMutation();
        return voiceJsonError("The remote media subscription was not accepted by the call service.", 502);
      }
      // Keep the lease across the follow-up SDP renegotiation request.
      return Response.json({ ok: true, ...result, mutationToken }, { headers: HEADERS });
    }

    return voiceJsonError("Unknown media operation.", 400);
  } catch {
    await releaseMutation();
    return voiceJsonError("The media negotiation request failed.", 502);
  }
}
