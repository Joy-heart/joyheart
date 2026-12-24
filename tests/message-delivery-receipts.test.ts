import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const migration = readFileSync(
  new URL("../supabase/migrations/20261224080000_joyheart_message_delivery_receipts.sql", import.meta.url),
  "utf8",
);

test("delivery receipts are distinct from read receipts", () => {
  assert.match(migration, /add column if not exists delivered_at timestamptz/i);
  assert.match(migration, /delivered_at is null/i);
  assert.match(migration, /read_at \(the recipient opened the chat\)/i);
});

test("only the authenticated recipient can acknowledge active conversation messages", () => {
  assert.match(migration, /v_actor := auth\.uid\(\)/i);
  assert.match(migration, /m\.status = 'active'/i);
  assert.match(migration, /sender_id <> v_actor/i);
  assert.match(migration, /profile_blocks/i);
  assert.match(migration, /deleted_at is null/i);
  assert.match(migration, /revoke all on function public\.joyheart_mark_conversation_delivered\(uuid\) from public, anon/i);
  assert.match(migration, /grant execute on function public\.joyheart_mark_conversation_delivered\(uuid\) to authenticated/i);
});

test("delivery acknowledgement never changes read state or message content", () => {
  assert.doesNotMatch(migration, /set read_at\s*=/i);
  assert.doesNotMatch(migration, /set body\s*=/i);
  assert.doesNotMatch(migration, /force row level security/i);
});

test("chat acknowledges delivery on realtime subscription and new inbound events", () => {
  const client = readFileSync(
    new URL("../app/components/messaging/ConversationClient.tsx", import.meta.url),
    "utf8",
  );
  const history = readFileSync(
    new URL("../app/lib/messaging/message-history.ts", import.meta.url),
    "utf8",
  );
  assert.match(history, /delivered_at\?: string \| null/);
  assert.match(history, /created_at,delivered_at,read_at/);
  assert.match(client, /joyheart_mark_conversation_delivered/);
  assert.match(client, /SUBSCRIBED/);
  assert.match(client, /Delivered/);
  assert.match(client, /Seen/);
});
