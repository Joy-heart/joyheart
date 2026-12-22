import { NextResponse, type NextRequest } from "next/server";
import { createSupabaseAdminClient } from "@/app/lib/supabase/admin";
import { createSupabaseServerClient } from "@/app/lib/supabase/server";

export const VOICE_NOTE_BUCKET = "joyheart-private-voice-notes";
export const VOICE_NOTE_MAX_BYTES = 10 * 1024 * 1024;
export const VOICE_NOTE_MAX_DURATION_MS = 120_000;
export const VOICE_NOTE_MIMES = ["audio/webm", "audio/mp4", "audio/ogg"] as const;
export const VOICE_NOTE_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const HEADERS = { "Cache-Control": "private, no-store", "Referrer-Policy": "no-referrer", "X-Content-Type-Options": "nosniff" };

export function voiceJsonError(error: string, status: number) {
  return NextResponse.json({ error }, { status, headers: HEADERS });
}
export function voiceSameOrigin(request: NextRequest) {
  return Boolean(request.headers.get("origin") === request.nextUrl.origin && request.headers.get("sec-fetch-site") !== "cross-site");
}
export async function requireVoiceUser() {
  const supabase = await createSupabaseServerClient();
  const { data: { user }, error } = await supabase.auth.getUser();
  return { supabase, user: !error && user?.email_confirmed_at ? user : null };
}
export function voiceAdmin() { return createSupabaseAdminClient(); }
export function voiceResponse(bytes: ArrayBuffer, mime: string) {
  return new Response(bytes, { status: 200, headers: { ...HEADERS, "Content-Type": mime, "Content-Disposition": "inline" } });
}
