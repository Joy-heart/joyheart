import { NextRequest } from "next/server";
import {
  VOICE_NOTE_MAX_BYTES, VOICE_NOTE_MIMES, requireVoiceUser, voiceJsonError, voiceSameOrigin,
} from "@/app/lib/messaging/voice-note-server";

export const dynamic = "force-dynamic";
const MAX_MULTIPART_BYTES = VOICE_NOTE_MAX_BYTES + 128 * 1024;

async function readBoundedForm(request: NextRequest) {
  const contentType = request.headers.get("content-type") || "";
  if (!/^multipart\\/form-data;\\s*boundary=/i.test(contentType)) return null;
  const declared = request.headers.get("content-length");
  if (declared !== null) {
    const size = Number(declared);
    if (!Number.isSafeInteger(size) || size < 0 || size > MAX_MULTIPART_BYTES) return null;
  }
  const reader = request.body?.getReader();
  if (!reader) return null;
  const chunks: Uint8Array[] = [];
  let total = 0;
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > MAX_MULTIPART_BYTES) { await reader.cancel(); return null; }
    chunks.push(value);
  }
  const body = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) { body.set(chunk, offset); offset += chunk.byteLength; }
  try { return await new Response(body, { headers: { "Content-Type": contentType } }).formData(); }
  catch { return null; }
}

function validAudioSignature(bytes: Uint8Array, mime: string) {
  if (mime === "audio/webm") return bytes.length >= 4 && bytes[0] === 0x1a && bytes[1] === 0x45 && bytes[2] === 0xdf && bytes[3] === 0xa3;
  if (mime === "audio/ogg") return bytes.length >= 4 && String.fromCharCode(...bytes.slice(0, 4)) === "OggS";
  if (mime === "audio/mp4") return bytes.length >= 12 && String.fromCharCode(...bytes.slice(4, 8)) === "ftyp";
  return false;
}

export async function POST(request: NextRequest) {
  if (!voiceSameOrigin(request)) return voiceJsonError("Cross-origin requests are not allowed.", 403);
  const { supabase, user } = await requireVoiceUser();
  if (!user) return voiceJsonError("Please sign in with your verified account.", 401);

  const form = await readBoundedForm(request);
  if (!form) return voiceJsonError("The upload form is invalid or exceeds the 10 MB limit.", 413);
  const conversationId = form.get("conversationId");
  const file = form.get("audio");
  if (typeof conversationId !== "string" || !(file instanceof File) || form.getAll("audio").length !== 1) {
    return voiceJsonError("Choose one voice note and a valid conversation.", 400);
  }
  const mime = file.type.toLowerCase().split(";")[0].trim();
  if (!(VOICE_NOTE_MIMES as readonly string[]).includes(mime)) return voiceJsonError("Use WebM, MP4 or Ogg audio.", 415);
  if (file.size < 1 || file.size > VOICE_NOTE_MAX_BYTES) return voiceJsonError("Voice notes must be between 1 byte and 10 MB.", 413);
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (!validAudioSignature(bytes, mime)) return voiceJsonError("The audio file is invalid.", 415);

  // Fail closed until a Worker-compatible parser verifies the encoded media duration.
  // Never persist or trust a duration supplied by the browser.
  return voiceJsonError("Voice-note uploads are temporarily unavailable while media validation is being completed.", 503);
}
