import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { groupedReactions, reactionsForMessage, toggleMemberReaction, type MessageReaction } from "../app/lib/messaging/reactions.ts";
import { otherIsTyping, shouldRefreshTyping, typingPayload, typingTopic, TYPING_IDLE_MS } from "../app/lib/messaging/typing.ts";

const migration = readFileSync(new URL("../supabase/migrations/20261218160000_joyheart_message_reactions_and_typing.sql", import.meta.url), "utf8");
const client = readFileSync(new URL("../app/components/messaging/ConversationClient.tsx", import.meta.url), "utf8");
const css = readFileSync(new URL("../app/globals.css", import.meta.url), "utf8");

const LOW = "11111111-1111-4111-8111-111111111111";
const HIGH = "22222222-2222-4222-8222-222222222222";
const MESSAGE = "66666666-6666-4666-8666-666666666666";

test("either participant can add, change and remove only their own reaction", () => {
  let rows: MessageReaction[] = [];
  rows = toggleMemberReaction(rows, MESSAGE, LOW, "heart");
  rows = toggleMemberReaction(rows, MESSAGE, HIGH, "laugh");
  assert.deepEqual(rows.map((row) => row.reaction).sort(), ["heart", "laugh"]);
  rows = toggleMemberReaction(rows, MESSAGE, LOW, "sad");
  assert.equal(rows.filter((row) => row.user_id === LOW).length, 1);
  assert.equal(rows.find((row) => row.user_id === LOW)?.reaction, "sad");
  rows = toggleMemberReaction(rows, MESSAGE, LOW, "sad");
  assert.equal(rows.some((row) => row.user_id === LOW), false);
  assert.equal(rows[0]?.user_id, HIGH);
  const visible = groupedReactions(reactionsForMessage(rows, { id: MESSAGE, deleted_at: "2026-12-18T00:00:00.000Z" }), LOW, HIGH, "Amina");
  assert.deepEqual(visible, []);
  const shown = groupedReactions(reactionsForMessage(rows, { id: MESSAGE, deleted_at: null }), LOW, HIGH, "Amina");
  assert.equal(shown[0]?.who, "Amina");
  assert.equal(shown[0]?.glyph, "😂");
});

test("typing presence is private, short-lived and not a message", () => {
  const topic = typingTopic("55555555-5555-4555-8555-555555555555");
  assert.equal(topic, "joyheart-typing:55555555-5555-4555-8555-555555555555");
  assert.equal(typingTopic("not-a-conversation"), null);
  assert.deepEqual(typingPayload(), { typing: true });
  assert.equal(Object.keys(typingPayload()).join(","), "typing");
  assert.equal(shouldRefreshTyping(0, TYPING_IDLE_MS), true);
  assert.equal(shouldRefreshTyping(1_000, 2_000), false);
  const state = {
    [HIGH]: [{ typing: true }],
    [LOW]: [{ typing: true }],
    outsider: [{ typing: true, body: "secret" }],
  };
  assert.equal(otherIsTyping(state, LOW, HIGH), true);
  assert.equal(otherIsTyping(state, LOW, LOW), false);
  assert.equal(otherIsTyping({ outsider: [{ typing: true }] }, LOW, HIGH), false);
  assert.match(migration, /primary key \(message_id, user_id\)/);
  assert.match(migration, /extension = 'presence'/);
  assert.doesNotMatch(migration, /extension in \('broadcast'/);
  assert.doesNotMatch(migration, /using \(true\)/);
  assert.doesNotMatch(migration, /update public\.messages/i);
  assert.doesNotMatch(migration, /joyheart_message_evidence/);
  assert.match(migration, /m\.status = 'active'/);
  assert.match(migration, /profile_blocks/);
  assert.match(migration, /delete from public\.message_reactions where message_id = new\.id/);
  assert.match(client, /private:\s*true/);
  assert.match(client, /track\(typingPayload\(\)\)/);
  assert.match(client, /untrack\(\)/);
  assert.doesNotMatch(client, /\.send\(/);
  assert.match(client, /min-height:44px|chat-reaction/);
  assert.match(css, /\.chat-reaction\{min-height:44px/);
  assert.match(css, /@media \(max-width:800px\)/);
});
