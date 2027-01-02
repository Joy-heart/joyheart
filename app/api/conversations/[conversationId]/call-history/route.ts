import { NextRequest } from "next/server";
import { requireVoiceUser, voiceAdmin, voiceJsonError } from "@/app/lib/messaging/voice-note-server";

export const dynamic = "force-dynamic";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const HEADERS = { "Cache-Control": "private, no-store", "Referrer-Policy": "no-referrer", "X-Content-Type-Options": "nosniff" };

export async function GET(request: NextRequest, context: { params: Promise<{ conversationId: string }> }) {
  const origin = request.headers.get("origin");
  const fetchSite = request.headers.get("sec-fetch-site");
  if ((origin !== null && origin !== request.nextUrl.origin)
      || (fetchSite !== null && fetchSite !== "same-origin")
      || (origin === null && fetchSite !== "same-origin")) {
    return voiceJsonError("Cross-origin requests are not allowed.", 403);
  }
  let auth: Awaited<ReturnType<typeof requireVoiceUser>>;
  try { auth = await requireVoiceUser(); } catch { return voiceJsonError("Please sign in again.", 401); }
  if (!auth.user) return voiceJsonError("Please sign in with your verified account.", 401);
  const { conversationId } = await context.params;
  if (!UUID.test(conversationId)) return voiceJsonError("Conversation not found.", 404);

  try {
    const admin = voiceAdmin();
    const { data, error } = await admin.from("call_sessions")
      .select("id,conversation_id,caller_id,callee_id,call_type,status,created_at,started_at,ended_at")
      .eq("conversation_id", conversationId)
      .or("caller_id.eq." + auth.user.id + ",callee_id.eq." + auth.user.id)
      .in("status", ["ended", "rejected", "missed"])
      .order("created_at", { ascending: true })
      .limit(100);
    if (error) {
      console.error("[JoyHeart call history] participant history query failed", { code: error.code ?? "UNKNOWN" });
      return voiceJsonError("Call history is temporarily unavailable.", 503);
    }
    return Response.json({ ok: true, calls: data ?? [] }, { headers: HEADERS });
  } catch {
    return voiceJsonError("Call history is temporarily unavailable.", 503);
  }
}
