import { type NextRequest } from "next/server";
import { UUID, jsonError, requireVerifiedUser, sameOrigin } from "@/app/lib/messaging/conversation-media-server";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  if (!sameOrigin(request) && request.headers.get("sec-fetch-site") === "cross-site") return jsonError("Not found.", 404);
  const { id } = await context.params;
  if (!UUID.test(id)) return jsonError("Not found.", 404);
  const { supabase, user } = await requireVerifiedUser();
  if (!user) return jsonError("Not found.", 404);
  const { data, error } = await supabase.rpc("joyheart_list_conversation_images", { p_conversation_id: id });
  if (error || !Array.isArray(data)) return jsonError("Not found.", 404);
  const images = data.flatMap((row) => {
    if (!row || typeof row !== "object") return [];
    const item = row as Record<string, unknown>;
    if (typeof item.id !== "string" || typeof item.message_id !== "string") return [];
    return [{
      id: item.id,
      messageId: item.message_id,
      position: item.position ?? null,
      width: item.width ?? null,
      height: item.height ?? null,
      createdAt: item.created_at ?? null,
      caption: typeof item.caption === "string" ? item.caption : "",
    }];
  });
  return Response.json({ images }, { headers: { "Cache-Control": "private, no-store" } });
}
