import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { POST } from "../app/api/conversation-media/voice-notes/route.ts";
import { GET, DELETE } from "../app/api/conversation-media/voice-notes/[id]/route.ts";
import { voiceAuth } from "./voice-note-server-mock.mjs";
import { voiceAdminState } from "./voice-note-admin-mock.mjs";

const user = { id: "11111111-1111-4111-8111-111111111111", email_confirmed_at: "2026-12-20T00:00:00Z" };
const id = "22222222-2222-4222-8222-222222222222";
function req({ body = null, headers = {} } = {}) {
  const h = new Headers({ origin: "https://joyheart.app", "sec-fetch-site": "same-origin" });
  for (const [key, value] of Object.entries(headers)) {
    if (value === null) h.delete(key);
    else h.set(key, String(value));
  }
  return { headers: h, nextUrl: { origin: "https://joyheart.app" }, body };
}
const ctx = { params: Promise.resolve({ id }) };
beforeEach(() => {
  Object.assign(voiceAuth, { user: null, authError: null, rpcError: null, rpcData: null, rpcCalls: [] });
  Object.assign(voiceAdminState, { calls: 0, rpcCalls: [], rpcResults: {}, rpcError: null, rpcData: null, downloadError: null, downloadData: null, downloadPath: null, uploadError: null, uploadCalls: [], removed: [], removeError: null });
});

test("anonymous upload is rejected before the request body is read", async () => {
  let reads = 0;
  const body = { getReader() { reads++; throw new Error("must not read"); } };
  const response = await POST(req({ body }) as never);
  assert.equal(response.status, 401);
  assert.equal(reads, 0);
  assert.equal(voiceAdminState.calls, 0);
});

test("interrupted multipart request streams return a controlled invalid-upload response", async () => {
  voiceAuth.user = user;
  const body = new ReadableStream({ start(controller) { controller.error(new Error("client disconnected")); } });
  const response = await POST(req({ body, headers: { "content-type": "multipart/form-data; boundary=joyheart" } }) as never);
  assert.equal(response.status, 413);
  assert.deepEqual(await response.json(), { error: "The upload form is invalid or exceeds the 10 MB limit." });
  assert.equal(voiceAdminState.calls, 0);
});

test("cross-origin playback is rejected before authentication or storage access", async () => {
  const response = await GET(req({ headers: { origin: "https://attacker.example", "sec-fetch-site": "cross-site" } }) as never, ctx);
  assert.equal(response.status, 404);
  assert.equal(voiceAuth.rpcCalls.length, 0);
  assert.equal(voiceAdminState.calls, 0);
});

test("playback without Origin is allowed only with same-origin Fetch Metadata", async () => {
  voiceAuth.user = user;
  voiceAuth.rpcData = { object_path: id + "/" + id, mime_type: "audio/webm" };
  voiceAdminState.downloadData = new Blob([new Uint8Array([1, 2, 3])], { type: "audio/webm" });
  const response = await GET(req({ headers: { origin: null, "sec-fetch-site": "same-origin" } }) as never, ctx);
  assert.equal(response.status, 200);
  assert.equal(voiceAuth.rpcCalls[0].name, "joyheart_authorize_voice_note");
});

test("playback without Origin or Fetch Metadata is rejected before authentication", async () => {
  const response = await GET(req({ headers: { origin: null, "sec-fetch-site": null } }) as never, ctx);
  assert.equal(response.status, 404);
  assert.equal(voiceAuth.rpcCalls.length, 0);
  assert.equal(voiceAdminState.calls, 0);
});

test("playback with mismatched Origin is rejected even when Fetch Metadata says same-origin", async () => {
  const response = await GET(req({ headers: { origin: "https://attacker.example", "sec-fetch-site": "same-origin" } }) as never, ctx);
  assert.equal(response.status, 404);
  assert.equal(voiceAuth.rpcCalls.length, 0);
  assert.equal(voiceAdminState.calls, 0);
});

test("anonymous playback never reaches the authorization RPC or private bucket", async () => {
  const response = await GET(req() as never, ctx);
  assert.equal(response.status, 404);
  assert.equal(voiceAuth.rpcCalls.length, 0);
  assert.equal(voiceAdminState.calls, 0);
});

test("playback authorization denial is indistinguishable from a missing note", async () => {
  voiceAuth.user = user;
  voiceAuth.rpcError = new Error("not authorized");
  const response = await GET(req() as never, ctx);
  assert.equal(response.status, 404);
  assert.equal(voiceAuth.rpcCalls[0].name, "joyheart_authorize_voice_note");
  assert.equal(voiceAdminState.calls, 0);
});

test("cross-origin deletion is rejected before authentication or mutation", async () => {
  const response = await DELETE(req({ headers: { origin: "https://attacker.example", "sec-fetch-site": "cross-site" } }) as never, ctx);
  assert.equal(response.status, 403);
  assert.equal(voiceAuth.rpcCalls.length, 0);
  assert.equal(voiceAdminState.calls, 0);
});

test("authorized playback streams only the private object returned by the authorization RPC", async () => {
  voiceAuth.user = user;
  voiceAuth.rpcData = { object_path: id + "/" + id, mime_type: "audio/webm" };
  voiceAdminState.downloadData = new Blob([new Uint8Array([1, 2, 3])], { type: "audio/webm" });
  const response = await GET(req() as never, ctx);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("content-type"), "audio/webm");
  assert.equal(response.headers.get("cache-control"), "private, no-store");
  assert.deepEqual([...new Uint8Array(await response.arrayBuffer())], [1, 2, 3]);
  assert.equal(voiceAdminState.downloadPath, id + "/" + id);
});

test("playback storage failure does not disclose storage details", async () => {
  voiceAuth.user = user;
  voiceAuth.rpcData = { object_path: id + "/" + id, mime_type: "audio/webm" };
  voiceAdminState.downloadError = new Error("private bucket failure");
  const response = await GET(req() as never, ctx);
  assert.equal(response.status, 404);
  assert.equal(voiceAdminState.calls, 1);
});

test("delete hides metadata first and treats physical object removal as best effort", async () => {
  voiceAuth.user = user;
  voiceAuth.rpcData = { object_path: id + "/" + id };
  voiceAdminState.removeError = new Error("temporary storage failure");
  const response = await DELETE(req() as never, ctx);
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { ok: true });
  assert.deepEqual(voiceAdminState.removed, [id + "/" + id]);
});

test("delete does not touch storage when ownership authorization fails", async () => {
  voiceAuth.user = user;
  voiceAuth.rpcError = new Error("not owner");
  const response = await DELETE(req() as never, ctx);
  assert.equal(response.status, 404);
  assert.equal(voiceAdminState.calls, 0);
});

const conversationId = "33333333-3333-4333-8333-333333333333";
function uploadRequest() {
  const form = new FormData();
  form.set("conversationId", conversationId);
  form.set("audio", new Blob([new Uint8Array([0x1a, 0x45, 0xdf, 0xa3, 1, 2, 3])], { type: "audio/webm" }), "voice.webm");
  const request = new Request("https://joyheart.app/api/conversation-media/voice-notes", {
    method: "POST",
    headers: { origin: "https://joyheart.app", "sec-fetch-site": "same-origin" },
    body: form,
  });
  Object.defineProperty(request, "nextUrl", { value: new URL("https://joyheart.app/api/conversation-media/voice-notes") });
  return request;
}
function preparedNote() {
  return { data: { id, object_path: conversationId + "/" + id }, error: null };
}

test("storage upload failure abandons the pending database row", async () => {
  voiceAuth.user = user;
  voiceAdminState.rpcResults.joyheart_server_prepare_voice_note_upload = preparedNote();
  voiceAdminState.uploadError = new Error("storage unavailable");
  const response = await POST(uploadRequest() as never);
  assert.equal(response.status, 503);
  assert.deepEqual(voiceAdminState.rpcCalls.map(call => call.name), [
    "joyheart_server_prepare_voice_note_upload",
    "joyheart_server_abandon_voice_note_upload",
  ]);
  assert.equal(voiceAdminState.uploadCalls.length, 1);
  assert.deepEqual(voiceAdminState.removed, []);
});

test("database completion failure removes the stored object and abandons the pending row", async () => {
  voiceAuth.user = user;
  voiceAdminState.rpcResults.joyheart_server_prepare_voice_note_upload = preparedNote();
  voiceAdminState.rpcResults.joyheart_server_complete_voice_note_upload = { data: null, error: new Error("database unavailable") };
  const response = await POST(uploadRequest() as never);
  assert.equal(response.status, 503);
  assert.deepEqual(voiceAdminState.removed, [conversationId + "/" + id]);
  assert.deepEqual(voiceAdminState.rpcCalls.map(call => call.name), [
    "joyheart_server_prepare_voice_note_upload",
    "joyheart_server_complete_voice_note_upload",
    "joyheart_server_abandon_voice_note_upload",
  ]);
});

test("successful upload completes the server lifecycle without exposing the object path", async () => {
  voiceAuth.user = user;
  voiceAdminState.rpcResults.joyheart_server_prepare_voice_note_upload = preparedNote();
  voiceAdminState.rpcResults.joyheart_server_complete_voice_note_upload = { data: null, error: null };
  const response = await POST(uploadRequest() as never);
  assert.equal(response.status, 201);
  const payload = await response.json();
  assert.deepEqual(payload, { ok: true, id, durationMs: 2000 });
  assert.equal(JSON.stringify(payload).includes(conversationId), false);
  assert.equal(voiceAdminState.uploadCalls[0].options.upsert, false);
  assert.deepEqual(voiceAdminState.rpcCalls.map(call => call.name), [
    "joyheart_server_prepare_voice_note_upload",
    "joyheart_server_complete_voice_note_upload",
  ]);
});


test("upload rejects a missing Origin even when Fetch Metadata claims same-origin", async () => {
  voiceAuth.user = user;
  const body = { getReader() { throw new Error("body must not be read"); } };
  const request = {
    headers: new Headers({ "sec-fetch-site": "same-origin" }),
    nextUrl: { origin: "https://joyheart.app" },
    body,
  };
  const response = await POST(request as never);
  assert.equal(response.status, 403);
  assert.equal(voiceAuth.rpcCalls.length, 0);
  assert.equal(voiceAdminState.calls, 0);
});

test("malformed prepared object paths abandon the pending note without uploading", async () => {
  voiceAuth.user = user;
  voiceAdminState.rpcResults.joyheart_server_prepare_voice_note_upload = {
    data: { id, object_path: "another-conversation/" + id },
    error: null,
  };
  const response = await POST(uploadRequest() as never);
  assert.equal(response.status, 503);
  assert.equal(voiceAdminState.uploadCalls.length, 0);
  assert.deepEqual(voiceAdminState.rpcCalls.map(call => call.name), [
    "joyheart_server_prepare_voice_note_upload",
    "joyheart_server_abandon_voice_note_upload",
  ]);
  assert.deepEqual(voiceAdminState.rpcCalls[1].args, {
    p_voice_note_id: id,
    p_actor_id: user.id,
  });
});
