import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const styles = readFileSync(new URL("../app/globals.css", import.meta.url), "utf8");
const conversation = readFileSync(new URL("../app/components/messaging/ConversationClient.tsx", import.meta.url), "utf8");

test("mobile chat composer uses one compact Meta-style control row", () => {
  assert.match(styles, /\.chat-layout \.chat-compose\s*\{[\s\S]*?grid-template-areas:[\s\S]*?"input voice photo send"/);
  assert.match(styles, /\.chat-layout \.chat-compose textarea\s*\{[\s\S]*?min-height:\s*40px[\s\S]*?max-height:\s*84px/);
  assert.match(styles, /\.chat-layout \.chat-compose \.chat-voice-open\s*\{[\s\S]*?grid-area:\s*voice/);
  assert.match(styles, /\.chat-layout \.chat-compose \.chat-image-picker\s*\{[\s\S]*?grid-area:\s*photo/);
  assert.match(styles, /\.chat-layout \.chat-compose > button\[type="submit"\]\s*\{[\s\S]*?grid-area:\s*send/);
  assert.match(styles, /@media \(max-width:\s*420px\)/);
  assert.doesNotMatch(conversation, /Keep personal details and meeting plans private/);
  assert.match(conversation, /className="member-action secondary chat-voice-open"/);
  assert.match(conversation, /className="member-action secondary chat-image-picker"/);
  assert.match(conversation, /className="member-action chat-send-button"/);
});

test("reply context and image drafts remain full-width rows above the composer controls", () => {
  assert.match(styles, /\.chat-layout \.chat-compose \.chat-compose-context,[\s\S]*?grid-column:\s*1 \/ -1/);
  assert.match(styles, /\.chat-layout \.chat-compose \.chat-drafts\s*\{[\s\S]*?grid-column:\s*1 \/ -1/);
});

test("mobile composer textarea stays a single compact line", () => {
  assert.match(styles, /@media \(max-width:\s*760px\)\s*\{[\s\S]*?\.chat-layout \.chat-compose textarea\s*\{[\s\S]*?height:\s*44px !important[\s\S]*?min-height:\s*44px !important[\s\S]*?max-height:\s*44px !important/);
});

test("connection lounge is an accessible top-layer sheet that releases the composer", () => {
  assert.match(styles, /\.chat-main-column > \.communication-lounge[\s\S]*?position: fixed !important/);
  assert.match(styles, /z-index: 9999 !important/);
  assert.match(styles, /env\(safe-area-inset-bottom\)/);
  assert.match(styles, /\.chat-main-column:has\(> \.communication-lounge \.communication-lounge-heading\) \.chat-compose/);
});

test("chat call and composer controls use consistent vector icons", () => {
  assert.match(conversation, /<ChatIcon name="phone" \/>/);
  assert.match(conversation, /<ChatIcon name="video" \/>/);
  assert.match(conversation, /<ChatIcon name="mic" \/>/);
  assert.match(conversation, /<ChatIcon name="plus" \/>/);
  assert.match(conversation, /<ChatIcon name="send" \/>/);
});
