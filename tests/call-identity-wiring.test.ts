import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

test("conversation passes the authenticated member identity directly to call controls", () => {
  const conversation = readFileSync(new URL("../app/components/messaging/ConversationClient.tsx", import.meta.url), "utf8");
  const lounge = readFileSync(new URL("../components/messaging/CommunicationLounge.tsx", import.meta.url), "utf8");
  assert.match(conversation, /<CommunicationLounge[^>]*currentUserId=\{currentUserId\}/);
  assert.match(lounge, /currentUserId: string;/);
  assert.match(lounge, /currentUserId=\{currentUserId\}/);
  assert.doesNotMatch(lounge, /setCurrentUserId/);
});

test("voice notes load on mount without being responsible for call identity", () => {
  const lounge = readFileSync(new URL("../components/messaging/CommunicationLounge.tsx", import.meta.url), "utf8");
  assert.match(lounge, /useEffect\(\(\)=>\{void refreshVoiceNotes\(\);\},\[refreshVoiceNotes\]\)/);
  assert.doesNotMatch(lounge, /await supabase\.auth\.getUser\(\)/);
});

test("call API accepts standard UUIDs and rejects malformed conversation IDs", () => {
  const route = readFileSync(new URL("../app/api/conversations/[conversationId]/calls/route.ts", import.meta.url), "utf8");
  const match = route.match(/const UUID = (\/(?:\\.|[^/])+\/i);/);
  assert.ok(match, "call route must declare its UUID validator");
  const uuid = new RegExp(match[1].slice(1, -2), "i");

  assert.equal(uuid.test("550e8400-e29b-41d4-a716-446655440000"), true);
  assert.equal(uuid.test("00000000-0000-4000-8000-000000000001"), true);
  assert.equal(uuid.test("550e8400-e29b-41d4-a716446655440000"), false);
  assert.equal(uuid.test("not-a-uuid"), false);
});
