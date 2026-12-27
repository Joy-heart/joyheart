import { NextRequest } from "next/server";
import { areCommunicationCallsAvailable } from "@/app/lib/messaging/communication-call-availability";
import { cloudflareSfuRequest } from "@/app/lib/messaging/cloudflare-realtime-server";
import { requireVoiceUser, voiceAdmin, voiceJsonError, voiceReadJsonBody, voiceSameOrigin } from "@/app/lib/messaging/voice-note-server";

export const dynamic = "force-dynamic";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const HEADERS = { "Cache-Control": "private, no-store", "Referrer-Policy": "no-referrer", "X-Content-Type-Options": "nosniff" };

function providerHttpStatus(error: unknown): number | null {
  if (!(error instanceof Error)) return null;
  const match = error.message.match(/Cloudflare Realtime request failed \((\d{3})\)/);
  return match ? Number(match[1]) : null;
}

function validProviderResult(value: unknown): value is Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const result = value as Record<string, unknown>;
  if ("errorCode" in result || "errors" in result) return false;
  // Cloudflare may return additional metadata. If it includes a session
  // description, however, it must be a structurally valid SDP description.
  if ("sessionDescription" in result) {
    const description = result.sessionDescription;
    if (!description || typeof description !== "object" || Array.isArray(description)) return false;
    const candidate = description as Record<string, unknown>;
    if (candidate.type !== "answer" || typeof candidate.sdp !== "string" || candidate.sdp.length === 0) return false;
  }
  return true;
}

export async function PUT(request: NextRequest, context: { params: Promise<{ sessionId: string }> }) {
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
  if (!body || typeof body !== "object" || !("sessionDescription" in body)) {
    return voiceJsonError("A session answer is required.", 400);
  }
  const description = body.sessionDescription;
  const suppliedMutationToken = "mutationToken" in body && typeof body.mutationToken === "string" ? body.mutationToken : null;
  if (!suppliedMutationToken || !UUID.test(suppliedMutationToken)) return voiceJsonError("The media negotiation token is missing or invalid.", 400);
  if (!description || typeof description !== "object"
      || !("type" in description) || description.type !== "answer"
      || !("sdp" in description) || typeof description.sdp !== "string"
      || description.sdp.length < 1 || description.sdp.length > 100_000) {
    return voiceJsonError("The session answer is invalid.", 400);
  }

  const startedAt = Date.now();
  let stage = "authorize_call";
  let claimedMutationToken: string | null = null;
  let mutationAdmin: ReturnType<typeof voiceAdmin> | null = null;
  const logFailure = (reason: string, details: Record<string, unknown> = {}) => {
    console.error("[JoyHeart calls] SFU renegotiation failed", {
      stage,
      reason,
      elapsedMs: Date.now() - startedAt,
      ...details,
    });
  };
  const releaseMutation = async () => {
    if (!claimedMutationToken || !mutationAdmin) return true;
    const token = claimedMutationToken;
    claimedMutationToken = null;
    try {
      const { error } = await mutationAdmin.rpc("joyheart_server_release_sfu_mutation", {
        p_call_session_id: sessionId, p_actor_id: auth.user!.id, p_mutation_token: token,
      });
      if (error) {
        logFailure("mutation_release_failed", { rpcCode: error.code ?? "UNKNOWN" });
        return false;
      }
      return true;
    } catch {
      logFailure("mutation_release_exception");
      return false;
    }
  };

  try {
    const admin = voiceAdmin();
    mutationAdmin = admin;

    stage = "authorize_call";
    const { data, error } = await admin.rpc("joyheart_server_authorize_call_session", {
      p_session_id: sessionId, p_actor_id: auth.user.id,
    });
    const call = Array.isArray(data) ? data[0] : data;
    if (error || !call) {
      logFailure("call_authorization_denied", error ? { rpcCode: error.code ?? "UNKNOWN" } : {});
      return voiceJsonError("This call is not available.", 404);
    }

    stage = "load_own_session";
    const { data: ownRows, error: ownError } = await admin.rpc("joyheart_server_get_own_sfu_session", {
      p_call_session_id: sessionId, p_actor_id: auth.user.id,
    });
    const own = Array.isArray(ownRows) ? ownRows[0] : ownRows;
    if (ownError || !own?.own_provider_session_id) {
      logFailure("own_media_session_missing", ownError ? { rpcCode: ownError.code ?? "UNKNOWN" } : {});
      return voiceJsonError("Your media session is unavailable. Please restart the call.", 409);
    }

    stage = "claim_mutation";
    const { data: claimRows, error: claimError } = await admin.rpc("joyheart_server_claim_sfu_mutation", {
      p_call_session_id: sessionId, p_actor_id: auth.user.id, p_existing_token: suppliedMutationToken,
    });
    const claim = Array.isArray(claimRows) ? claimRows[0] : claimRows;
    if (claimError || !claim?.claimed || typeof claim.mutation_token !== "string") {
      logFailure("mutation_claim_denied", {
        ...(claimError ? { rpcCode: claimError.code ?? "UNKNOWN" } : {}),
        claimState: typeof claim?.claim_state === "string" ? claim.claim_state : "not_claimed",
      });
      return voiceJsonError("Another media change is already running. Please wait and try again.", 409);
    }
    claimedMutationToken = claim.mutation_token;

    stage = "cloudflare_renegotiate";
    const result = await cloudflareSfuRequest<unknown>(
      "/sessions/" + encodeURIComponent(String(own.own_provider_session_id)) + "/renegotiate",
      { method: "PUT", body: JSON.stringify({ sessionDescription: description }) },
    );
    if (!validProviderResult(result)) {
      logFailure("invalid_provider_success_response");
      await releaseMutation();
      return voiceJsonError("The media service returned an invalid negotiation response. Please restart the call.", 502);
    }

    stage = "release_mutation";
    const released = await releaseMutation();
    if (!released) {
      return voiceJsonError("The media answer was accepted, but the call could not finish its media update. Please retry the call.", 502);
    }
    console.info("[JoyHeart calls] SFU renegotiation accepted", {
      stage: "complete",
      elapsedMs: Date.now() - startedAt,
    });
    return Response.json({ ok: true, ...result }, { headers: HEADERS });
  } catch (error) {
    const status = providerHttpStatus(error);
    logFailure(status ? "cloudflare_http_error" : error instanceof SyntaxError ? "invalid_provider_json" : "unexpected_exception", {
      ...(status ? { providerHttpStatus: status } : {}),
      errorName: error instanceof Error ? error.name : "UnknownError",
    });
    await releaseMutation();
    return voiceJsonError(
      status ? "The media service rejected the connection update. Please restart the call." : "The media answer could not be submitted. Please restart the call.",
      502,
    );
  }
}
