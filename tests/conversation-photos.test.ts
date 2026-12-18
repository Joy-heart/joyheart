import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { deliverApprovedPhoto, primaryApprovedPhoto, selectConversationPhoto } from "../app/lib/photos/approved-photo.ts";
import {
  avatarDisplay,
  conversationPhotoRequests,
  initialsFromName,
  loadConversationPhotos,
  messagePhotoPlacement,
} from "../app/lib/messaging/conversation-photos.ts";

const LOW = "11111111-1111-4111-8111-111111111111";
const HIGH = "22222222-2222-4222-8222-222222222222";
const SECRET = "22222222-2222-4222-8222-222222222222/private-object.webp";

const client = readFileSync(new URL("../app/components/messaging/ConversationClient.tsx", import.meta.url), "utf8");
const route = readFileSync(new URL("../app/api/profile-photos/conversation/[memberId]/route.ts", import.meta.url), "utf8");
const css = readFileSync(new URL("../app/globals.css", import.meta.url), "utf8");
const page = readFileSync(new URL("../app/messages/[conversationId]/page.tsx", import.meta.url), "utf8");

test("each account keeps its own photo on the right and the other photo on the left", () => {
  for (const viewer of [LOW, HIGH]) {
    const other = viewer === LOW ? HIGH : LOW;
    assert.deepEqual(messagePhotoPlacement(viewer, viewer), { side: "right", own: true });
    assert.deepEqual(messagePhotoPlacement(other, viewer), { side: "left", own: false });
  }
  assert.match(client, /chat-row" \+ \(own \? " mine"/);
  assert.match(css, /\.chat-row\.mine\{[^}]*flex-direction:row-reverse/);
  assert.match(css, /\.chat-avatar,\.chat-avatar-fallback\{[^}]*border-radius:50%/);
  assert.match(page, /currentDisplayName=\{loaded\.currentDisplayName\}/);
  assert.match(page, /otherDisplayName=\{loaded\.displayName\}/);
});

test("a conversation loads each participant photo once and never per message", async () => {
  const calls: string[] = [];
  const requests = conversationPhotoRequests(LOW, HIGH);
  assert.deepEqual(requests.map((request) => request.memberId), [LOW, HIGH]);
  assert.equal(new Set(requests.map((request) => request.path)).size, 2);
  for (const request of requests) {
    assert.equal(request.path.includes("storage"), false);
    assert.equal(request.path.includes("joyheart-profile-photos"), false);
  }

  const photos = await loadConversationPhotos(LOW, HIGH, async (url) => {
    calls.push(url);
    if (url.endsWith(encodeURIComponent(LOW))) {
      return new Response(new Uint8Array([1, 2, 3]), { status: 200, headers: { "content-type": "image/webp" } });
    }
    return new Response(null, { status: 404 });
  }, () => "blob:lina");

  const messages = Array.from({ length: 10 }, (_, index) => ({ sender_id: index % 2 === 0 ? LOW : HIGH }));
  for (const message of messages) avatarDisplay(photos[message.sender_id], false);
  assert.equal(calls.length, 2);
  assert.equal(photos[LOW], "blob:lina");
  assert.equal(photos[HIGH], null);
  assert.equal(avatarDisplay(photos[LOW], false), "photo");
  assert.equal(avatarDisplay(photos[HIGH], false), "fallback");
  assert.equal(avatarDisplay(photos[LOW], true), "fallback");
});

test("missing photos, expired responses and non-images use the fallback", async () => {
  assert.equal(initialsFromName("Amina Hassan"), "AH");
  assert.equal(initialsFromName("Lina"), "L");
  assert.equal(initialsFromName("Your match"), "");
  assert.equal(initialsFromName("You"), "");

  async function load(response: Response) {
    return loadConversationPhotos(LOW, HIGH, async () => response.clone(), () => "blob:unused");
  }
  for (const response of [
    new Response(null, { status: 404 }),
    new Response("expired", { status: 400 }),
    new Response("<svg></svg>", { status: 200, headers: { "content-type": "image/svg+xml" } }),
    new Response(new Uint8Array(), { status: 200, headers: { "content-type": "image/webp" } }),
  ]) {
    const photos = await load(response);
    assert.equal(photos[LOW], null);
    assert.equal(photos[HIGH], null);
  }
});

test("only the oldest approved photo is the primary, including for the signed-in member", () => {
  const photos = [
    { id: "pending", created_at: "2020-01-01T00:00:00.000Z", moderation_status: "pending", storage_path: "pending.webp", user_id: LOW },
    { id: "rejected", created_at: "2021-01-01T00:00:00.000Z", moderation_status: "rejected", storage_path: "rejected.webp", user_id: LOW },
    { id: "b", created_at: "2024-01-01T00:00:00.000Z", moderation_status: "approved", storage_path: "later.webp", user_id: LOW },
    { id: "a", created_at: "2024-01-01T00:00:00.000Z", moderation_status: "approved", storage_path: "same-time.webp", user_id: LOW },
    { id: "z", created_at: "2023-01-01T00:00:00.000Z", moderation_status: "approved", storage_path: "primary.webp", user_id: LOW },
    { id: "other", created_at: "2019-01-01T00:00:00.000Z", moderation_status: "approved", storage_path: "someone-else.webp", user_id: HIGH },
  ];
  assert.equal(primaryApprovedPhoto(photos.filter((photo) => photo.user_id === LOW))?.storage_path, "primary.webp");
  assert.equal(selectConversationPhoto({ viewerId: LOW, memberId: LOW, ownPhotos: photos, participantPhoto: null })?.storagePath, "primary.webp");
  assert.equal(selectConversationPhoto({
    viewerId: LOW,
    memberId: LOW,
    ownPhotos: photos.filter((photo) => photo.moderation_status !== "approved"),
    participantPhoto: { storage_path: "should-not-use.webp" },
  }), null);
  assert.equal(selectConversationPhoto({
    viewerId: LOW,
    memberId: HIGH,
    ownPhotos: photos,
    participantPhoto: null,
  }), null);
  assert.equal(selectConversationPhoto({
    viewerId: LOW,
    memberId: HIGH,
    ownPhotos: photos,
    participantPhoto: { storage_path: "match.webp", mime_type: "image/webp" },
  })?.storagePath, "match.webp");
});

test("signed photo bytes do not reveal the private storage path", async () => {
  let signedPath = "";
  let expires = 0;
  const response = await deliverApprovedPhoto({
    storagePath: SECRET,
    mimeType: "image/webp",
    createSignedUrl: async (path, expiresIn) => {
      signedPath = path;
      expires = expiresIn;
      return { data: { signedUrl: "https://storage.example.test/signed" }, error: null };
    },
    fetchImpl: async () => new Response(new Uint8Array([9, 8, 7]), { status: 200, headers: { "content-type": "image/webp" } }),
  });
  assert.equal(signedPath, SECRET);
  assert.equal(expires, 30);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("content-type"), "image/webp");
  assert.equal(response.headers.get("cache-control"), "private, no-store");
  assert.equal(response.headers.get("location"), null);
  const shown = await response.text();
  assert.equal(shown.includes(SECRET), false);
  assert.equal(shown.includes("storage.example.test"), false);

  const expired = await deliverApprovedPhoto({
    storagePath: SECRET,
    mimeType: "image/webp",
    createSignedUrl: async () => ({ data: { signedUrl: "https://storage.example.test/expired" }, error: null }),
    fetchImpl: async () => new Response("expired", { status: 400 }),
  });
  assert.equal(expired.status, 404);
  assert.equal((await expired.text()).includes(SECRET), false);

  const svg = await deliverApprovedPhoto({
    storagePath: SECRET,
    mimeType: "image/svg+xml",
    createSignedUrl: async () => ({ data: { signedUrl: "https://storage.example.test/svg" }, error: null }),
    fetchImpl: async () => new Response("<svg></svg>", { status: 200, headers: { "content-type": "image/svg+xml" } }),
  });
  assert.equal(svg.status, 404);
});

test("the conversation avatar route stays on the private approved-photo path", () => {
  assert.match(route, /joyheart_get_member_primary_photo/);
  assert.match(route, /p_viewer_id: user\.id/);
  assert.match(route, /moderation_status", "approved"/);
  assert.match(route, /selectConversationPhoto/);
  assert.match(route, /deliverApprovedPhoto/);
  assert.match(route, /user\.id === memberId/);
  assert.doesNotMatch(route, /getPublicUrl/);
  assert.doesNotMatch(route, /NextResponse\.json/);
  assert.equal(client.split("loadConversationPhotos(").length - 1, 1);
  assert.doesNotMatch(client, /from\("profile_photos"\)/);
  assert.doesNotMatch(client, /getPublicUrl/);
  assert.doesNotMatch(client, /storage_path/);
  assert.match(client, /joyheart_send_message/);
  assert.match(client, /joyheart_edit_message/);
  assert.match(client, /joyheart_delete_message/);
  assert.match(client, /postgres_changes/);
  assert.match(client, /joyheart_block_member/);
  assert.match(client, /Say hello/);
  assert.match(client, /joyheart-mark\.svg/);
});
