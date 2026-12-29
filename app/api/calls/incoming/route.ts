import { NextRequest } from "next/server";
import { areCommunicationCallsAvailable } from "@/app/lib/messaging/communication-call-availability";
import { requireVoiceUser, voiceAdmin, voiceJsonError } from "@/app/lib/messaging/voice-note-server";

export const dynamic = "force-dynamic";
const HEADERS = { "Cache-Control": "private, no-store", "Referrer-Policy": "no-referrer", "X-Content-Type-Options": "nosniff" };

export async function GET(request: NextRequest) {
  const origin = request.headers.get("origin");
  const fetchSite = request.headers.get("sec-fetch-site");
  if ((origin !== null && origin !== request.nextUrl.origin)
      || (fetchSite !== null && fetchSite !== "same-origin")
      || (origin === null && fetchSite !== "same-origin")) {
    return voiceJsonError("Cross-origin requests are not allowed.", 403);
  }
  if (!areCommunicationCallsAvailable()) return Response.json({ ok: true, call: null }, { headers: HEADERS });

  let auth: Awaited<ReturnType<typeof requireVoiceUser>>;
  try { auth = await requireVoiceUser(); } catch { return voiceJsonError("Please sign in again.", 401); }
  if (!auth.user) return voiceJsonError("Please sign in with your verified account.", 401);

  try {
    const admin = voiceAdmin();
    const { data, error } = await admin.rpc("joyheart_server_discover_incoming_call", {
      p_actor_id: auth.user.id,
    });
    if (error) return voiceJsonError("Incoming call status is temporarily unavailable.", 503);
    const call = Array.isArray(data) ? data[0] : data;
    if (call?.status === "ringing") {
      const createdAt = Date.parse(call.created_at);
      if (!Number.isFinite(createdAt) || Date.now() - createdAt >= 30_000) {
        const { error: expireError } = await admin.rpc("joyheart_server_expire_call_session", {
          p_session_id: call.id,
        });
        if (expireError) return voiceJsonError("Missed-call status is temporarily unavailable.", 503);
        return Response.json({ ok: true, call: null }, { headers: HEADERS });
      }
    }
    return Response.json({ ok: true, call: call ?? null }, { headers: HEADERS });
  } catch {
    return voiceJsonError("Incoming call status is temporarily unavailable.", 503);
  }
}
