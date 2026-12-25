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
