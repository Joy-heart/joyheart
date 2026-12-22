import { NextRequest } from "next/server";
import { areCommunicationCallsAvailable } from "@/app/lib/messaging/communication-call-availability";
import { requireVoiceUser, voiceAdmin, voiceJsonError, voiceReadJsonBody, voiceSameOrigin } from "@/app/lib/messaging/voice-note-server";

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
  const parsedBody = await voiceReadJsonBody(request);
  if (!parsedBody.ok) return voiceJsonError(parsedBody.status === 413 ? "Request body is too large." : "Invalid request body.", parsedBody.status);
  const body = parsedBody.value;
  if (!body || typeof body !== "object" || !("mutationToken" in body)
      || typeof body.mutationToken !== "string" || !UUID.test(body.mutationToken)) {
    return voiceJsonError("The media negotiation token is invalid.", 400);
  }

  try {
    const admin = voiceAdmin();
    const { data, error } = await admin.rpc("joyheart_server_authorize_call_session", {
      p_session_id: sessionId,
      p_actor_id: auth.user.id,
    });
    const call = Array.isArray(data) ? data[0] : data;
    if (error || !call) return voiceJsonError("This call is no longer available.", 404);

    const { data: released, error: releaseError } = await admin.rpc("joyheart_server_release_sfu_mutation", {
      p_call_session_id: sessionId,
      p_actor_id: auth.user.id,
      p_mutation_token: body.mutationToken,
    });
    if (releaseError || released !== true) {
      return voiceJsonError("The media negotiation lease could not be completed.", 409);
    }
    return Response.json({ ok: true }, { headers: HEADERS });
  } catch {
    return voiceJsonError("The media negotiation could not be completed.", 503);
  }
}
