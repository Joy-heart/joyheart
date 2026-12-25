import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

test("incoming calls create a persistent notification for the invited participant only", () => {
  const migration = readFileSync(new URL("../supabase/migrations/20261225090000_joyheart_call_push_notifications.sql", import.meta.url), "utf8");
  assert.match(migration, /after insert on public\.call_sessions/);
  assert.match(migration, /new\.callee_id, new\.caller_id, new\.conversation_id, new\.id, 'call'/);
  assert.match(migration, /m\.status = 'active'/);
  assert.match(migration, /profile_blocks/);
  assert.match(migration, /member_notifications_call_recipient_unique/);
});

test("call push delivery revalidates the live invitation before sending", () => {
  const sender = readFileSync(new URL("../supabase/functions/joyheart-send-push/index.ts", import.meta.url), "utf8");
  assert.match(sender, /notification\.kind === "call"/);
  assert.match(sender, /from\("call_sessions"\)/);
  assert.match(sender, /call\.status !== "ringing"/);
  assert.match(sender, /call\.callee_id !== notification\.recipient_id/);
  assert.match(sender, /Incoming " \+ callType \+ " call/);
  assert.match(sender, /kind: isCall \? "call" : "message"/);
});

test("call status changes update the persistent notification to missed, declined or ended", () => {
  const migration = readFileSync(new URL("../supabase/migrations/20261225090000_joyheart_call_push_notifications.sql", import.meta.url), "utf8");
  assert.match(migration, /after update of status on public\.call_sessions/);
  assert.match(migration, /'missed' then 'Missed ' \|\| new\.call_type \|\| ' call'/);
  assert.match(migration, /'rejected' then 'Declined ' \|\| new\.call_type \|\| ' call'/);
});

test("visible conversation suppresses duplicate call push while background and closed states still alert", () => {
  const worker = readFileSync(new URL("../public/sw.js", import.meta.url), "utf8");
  assert.match(worker, /payload\.kind === "call"/);
  assert.match(worker, /client\.visibilityState !== "visible"/);
  assert.match(worker, /new URL\(client\.url\)\.pathname === url/);
  assert.match(worker, /showNotification\(title/);
});

test("expired invitations are persisted as missed and stale push delivery is skipped", () => {
  const migration = readFileSync(new URL("../supabase/migrations/20261225090000_joyheart_call_push_notifications.sql", import.meta.url), "utf8");
  const route = readFileSync(new URL("../app/api/conversations/[conversationId]/calls/route.ts", import.meta.url), "utf8");
  const sender = readFileSync(new URL("../supabase/functions/joyheart-send-push/index.ts", import.meta.url), "utf8");
  assert.match(migration, /joyheart_server_expire_call_session/);
  assert.match(migration, /created_at >= now\(\) - interval '60 seconds'/);
  assert.match(route, /joyheart_server_expire_call_session/);
  assert.match(sender, /Date\.now\(\) - Date\.parse\(call\.created_at\) >= 60_000/);
});
