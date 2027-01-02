import { NextRequest } from "next/server";
import { Input, BlobSource, ALL_FORMATS } from "mediabunny";
import {
  VOICE_NOTE_BUCKET, VOICE_NOTE_MAX_BYTES, VOICE_NOTE_MAX_DURATION_MS,
  VOICE_NOTE_MIMES, VOICE_NOTE_UUID, requireVoiceUser, voiceAdmin,
  voiceJsonError, voiceSameOrigin,
} from "@/app/lib/messaging/voice-note-server";

export const dynamic = "force-dynamic";
const MAX_MULTIPART_BYTES = VOICE_NOTE_MAX_BYTES + 128 * 1024;

async function readBoundedForm(request: NextRequest) {
  const contentType = request.headers.get("content-type") || "";
  if (!/^multipart\/form-data;\s*boundary=/i.test(contentType)) return null;
  const declared = request.headers.get("content-length");
  if (declared !== null) {
    const size = Number(declared);
    if (!Number.isSafeInteger(size) || size < 0 || size > MAX_MULTIPART_BYTES) return null;
  }
  const reader = request.body?.getReader();
  if (!reader) return null;
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      if (!value) continue;
      total += value.byteLength;
      if (total > MAX_MULTIPART_BYTES) {
        try { await reader.cancel(); } catch { /* the request stream may already be errored */ }
        return null;
      }
      chunks.push(value);
    }
  } catch {
    // A client can abort or fail the request stream mid-upload. Treat that as
    // an invalid envelope rather than leaking a framework-level exception.
    try { await reader.cancel(); } catch { /* already errored or cancelled */ }
    return null;
  } finally {
    try { reader.releaseLock(); } catch { /* stream may still own the lock */ }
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
  // AAC ADTS frames begin with the 12-bit sync word 0xFFF.
  if (mime === "audio/aac") return bytes.length >= 7 && bytes[0] === 0xff && (bytes[1] & 0xf6) === 0xf0;
  return false;
}

async function inspectAudio(bytes: Uint8Array, mime: string) {
  const input = new Input({
    source: new BlobSource(new Blob([bytes], { type: mime })),
    formats: ALL_FORMATS,
  });
  try {
    const audioTracks = await input.getAudioTracks();
    const videoTracks = await input.getVideoTracks();
    if (audioTracks.length !== 1 || videoTracks.length !== 0) return null;
    // Browser MediaRecorder WebM files (notably Android Chrome) can omit a
    // container-level duration. Measure the encoded audio track itself instead
    // of requiring duration metadata on the whole input.
    const track = audioTracks[0];
    const [endTimestamp, firstTimestamp] = await Promise.all([
      track.computeDurationOrNull(),
      track.getFirstTimestamp(),
    ]);
    if (endTimestamp === null || !Number.isFinite(endTimestamp) || !Number.isFinite(firstTimestamp)) return null;
    const duration = endTimestamp - firstTimestamp;
    if (!Number.isFinite(duration) || duration <= 0 || duration * 1000 > VOICE_NOTE_MAX_DURATION_MS) return null;
    return Math.ceil(duration * 1000);
  } finally {
    input.dispose();
  }
}

export async function POST(request: NextRequest) {
  if (!voiceSameOrigin(request)) return voiceJsonError("Cross-origin requests are not allowed.", 403);
  let auth: Awaited<ReturnType<typeof requireVoiceUser>>;
  try { auth = await requireVoiceUser(); }
  catch { return voiceJsonError("Please sign in again.", 401); }
  const { user } = auth;
  if (!user) return voiceJsonError("Please sign in with your verified account.", 401);

  const form = await readBoundedForm(request);
  if (!form) return voiceJsonError("The upload form is invalid or exceeds the 10 MB limit.", 413);
  const conversationId = form.get("conversationId");
  const file = form.get("audio");
  if (typeof conversationId !== "string" || !VOICE_NOTE_UUID.test(conversationId)
      || !(file instanceof File) || form.getAll("audio").length !== 1) {
    return voiceJsonError("Choose one voice note and a valid conversation.", 400);
  }
  const mime = file.type.toLowerCase().split(";")[0].trim();
  if (!(VOICE_NOTE_MIMES as readonly string[]).includes(mime)) {
    return voiceJsonError("Use WebM, MP4, Ogg or AAC audio.", 415);
  }
  if (file.size < 1 || file.size > VOICE_NOTE_MAX_BYTES) return voiceJsonError("Voice notes must be between 1 byte and 10 MB.", 413);

  let bytes: Uint8Array;
  let durationMs: number | null;
  try {
    bytes = new Uint8Array(await file.arrayBuffer());
    if (!validAudioSignature(bytes, mime)) return voiceJsonError("The audio file is invalid.", 415);
    durationMs = await inspectAudio(bytes, mime);
  } catch {
    return voiceJsonError("The audio file could not be safely verified.", 415);
  }
  if (durationMs === null) {
    console.warn("[JoyHeart voice notes] audio metadata validation failed", {
      mime,
      byteSize: file.size,
      durationComputed: false,
      reason: "expected one audio track, no video track, and a finite duration <= 120 seconds",
    });
    return voiceJsonError("We could not verify this recording's duration. Please try recording again or choose a supported audio file.", 415);
  }

  let admin: ReturnType<typeof voiceAdmin>;
  try { admin = voiceAdmin(); }
  catch { return voiceJsonError("Voice notes are temporarily unavailable.", 503); }

  let noteId: string | null = null;
  let objectPath: string | null = null;
  let objectUploaded = false;
  try {
    const { data: prepared, error: prepareError } = await admin.rpc("joyheart_server_prepare_voice_note_upload", {
      p_conversation_id: conversationId,
      p_actor_id: user.id,
      p_mime_type: mime,
      p_byte_size: file.size,
      p_duration_ms: durationMs,
    });
    const note = Array.isArray(prepared) ? prepared[0] : prepared;
    if (prepareError || !note || typeof note.id !== "string" || !VOICE_NOTE_UUID.test(note.id)) {
      return voiceJsonError("This conversation is unavailable or the upload could not be prepared.", 403);
    }
    // Retain a valid returned id before validating the path. If the RPC response
    // is malformed, the catch path can still ask the server to abandon this
    // actor's pending row; the RPC independently enforces sender ownership.
    noteId = note.id;
    if (typeof note.object_path !== "string"
        || note.object_path !== conversationId + "/" + note.id) {
      throw new Error("invalid_prepared_voice_note_path");
    }
    objectPath = note.object_path;

    const { error: uploadError } = await admin.storage.from(VOICE_NOTE_BUCKET).upload(
      objectPath, new Blob([bytes], { type: mime }),
      { contentType: mime, upsert: false },
    );
    if (uploadError) throw new Error("storage_upload_failed");
    objectUploaded = true;

    const { error: completeError } = await admin.rpc("joyheart_server_complete_voice_note_upload", {
      p_voice_note_id: noteId,
      p_actor_id: user.id,
    });
    if (completeError) throw new Error("database_completion_failed");

    return Response.json({ ok: true, id: noteId, durationMs }, {
      status: 201,
      headers: { "Cache-Control": "private, no-store", "Referrer-Policy": "no-referrer", "X-Content-Type-Options": "nosniff" },
    });
  } catch {
    if (objectUploaded && objectPath) {
      try { await admin.storage.from(VOICE_NOTE_BUCKET).remove([objectPath]); } catch { /* best-effort cleanup */ }
    }
    if (noteId) {
      try {
        await admin.rpc("joyheart_server_abandon_voice_note_upload", {
          p_voice_note_id: noteId,
          p_actor_id: user.id,
        });
      } catch { /* best-effort cleanup */ }
    }
    return voiceJsonError("The voice note could not be saved. Please try again.", 503);
  }
}
