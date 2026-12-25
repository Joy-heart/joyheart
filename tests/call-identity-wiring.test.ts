import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");

test("conversation passes the authenticated member identity directly to call controls", () => {
  const conversation = read("../app/components/messaging/ConversationClient.tsx");
  const lounge = read("../components/messaging/CommunicationLounge.tsx");
  assert.match(conversation, /<CommunicationLounge[^>]*currentUserId=\\{currentUserId\\}/);
  assert.match(lounge, /currentUserId: string;/);
  assert.match(lounge, /currentUserId=\\{currentUserId\\}/);
  assert.doesNotMatch(lounge, /setCurrentUserId/);
});

test("voice notes load on mount without being responsible for call identity", () => {
  const lounge = read("../components/messaging/CommunicationLounge.tsx");
  assert.match(lounge, /useEffect\\(\\(\\)=>\\{void refreshVoiceNotes\\(\\);\\},\\[refreshVoiceNotes\\]\\)/);
  assert.doesNotMatch(lounge, /await supabase\\.auth\\.getUser\\(\\)/);
});

test("the loaded conversation UUID is passed unchanged through every call component", () => {
  const page = read("../app/messages/[conversationId]/page.tsx");
  const conversation = read("../app/components/messaging/ConversationClient.tsx");
  const lounge = read("../components/messaging/CommunicationLounge.tsx");
  const controls = read("../components/messaging/LiveCallControls.tsx");

  assert.match(page, /conversationId=\\{loaded\\.conversationId\\}/);
  assert.match(conversation, /conversationId: string;/);
  assert.match(conversation, /<CommunicationLounge[\\s\\S]*?conversationId=\\{conversationId\\}/);
  assert.match(lounge, /conversationId: string;/);
  assert.match(lounge, /<LiveCallControls[\\s\\S]*?conversationId=\\{conversationId\\}/);
  assert.match(controls, /encodeURIComponent\\(conversationId\\)/);
  assert.match(controls, /\\/api\\/conversations\\/.*\\/calls/);
});

test("call API validates the route conversation ID before creating or listing calls", () => {
  const route = read("../app/api/conversations/[conversationId]/calls/route.ts");
  assert.match(route, /params/);
  assert.match(route, /UUID\\.test\\(conversationId\\)/);
  assert.match(route, /joyheart_server_create_call_session/);
});
