import { NextResponse, type NextRequest } from "next/server";
import { createSupabaseAdminClient } from "@/app/lib/supabase/admin";
import { createSupabaseServerClient } from "@/app/lib/supabase/server";

export const VOICE_NOTE_BUCKET = "joyheart-private-voice-notes";
export const VOICE_NOTE_MAX_BYTES = 10 * 1024 * 1024;
export const VOICE_NOTE_MAX_DURATION_MS = 120_000;
export const VOICE_NOTE_MIMES = ["audio/webm", "audio/mp4", "audio/ogg", "audio/aac"] as const;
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


export async function voiceReadJsonBody(request: NextRequest, maxBytes = 128 * 1024): Promise<
  { ok: true; value: unknown } | { ok: false; status: 400 | 413 }
> {
  const declaredLength = request.headers.get("content-length");
  if (declaredLength && /^\d+$/.test(declaredLength) && Number(declaredLength) > maxBytes) {
    return { ok: false, status: 413 };
  }
  if (!request.body) return { ok: false, status: 400 };
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => undefined);
        return { ok: false, status: 413 };
      }
      chunks.push(value);
    }
    const bytes = new Uint8Array(total);
    let offset = 0;
    for (const chunk of chunks) {
      bytes.set(chunk, offset);
      offset += chunk.byteLength;
    }
    try {
      return { ok: true, value: JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)) as unknown };
    } catch {
      return { ok: false, status: 400 };
    }
  } catch {
    return { ok: false, status: 400 };
  } finally {
    reader.releaseLock();
  }
}
