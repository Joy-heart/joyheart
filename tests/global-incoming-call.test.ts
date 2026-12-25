import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

test("incoming call discovery is limited to the authenticated callee and active unblocked match", () => {
  const migration = readFileSync(new URL("../supabase/migrations/20261225090000_joyheart_call_push_notifications.sql", import.meta.url), "utf8");
  const route = readFileSync(new URL("../app/api/calls/incoming/route.ts", import.meta.url), "utf8");
  assert.match(migration, /joyheart_server_discover_incoming_call/);
  assert.match(migration, /s\.callee_id = p_actor_id/);
  assert.match(migration, /m\.status = 'active'/);
  assert.match(migration, /profile_blocks/);
  assert.match(migration, /s\.status = 'ringing'/);
  assert.match(route, /requireVoiceUser/);
  assert.match(route, /p_actor_id: auth\.user\.id/);
});

test("incoming call listener presents answer and decline controls on member pages", () => {
  const listener = readFileSync(new URL("../app/components/messaging/IncomingCallListener.tsx", import.meta.url), "utf8");
  const layout = readFileSync(new URL("../app/components/public/NoIndexLayout.tsx", import.meta.url), "utf8");
  assert.match(listener, /fetch\("\/api\/calls\/incoming"/);
  assert.match(listener, /setInterval\(\(\)=>void refresh\(\),2500\)/);
  assert.match(listener, /transition\("active"\)/);
  assert.match(listener, /transition\("rejected"\)/);
  assert.match(listener, /router\.push\("\/messages\/" \+ encodeURIComponent\(call\.conversation_id\)\)/);
  assert.match(listener, /pathname !== "\/messages\/" \+ nextCall\.conversation_id/);
  assert.match(listener, /pathname === "\/messages\/" \+ call\.conversation_id/);
  assert.match(layout, /<IncomingCallListener \/>/);
});

test("global incoming call discovery marks expired invitations missed", () => {
  const migration = readFileSync(new URL("../supabase/migrations/20261225090000_joyheart_call_push_notifications.sql", import.meta.url), "utf8");
  assert.match(migration, /s\.created_at < now\(\) - interval '60 seconds'/);
  assert.match(migration, /set status = 'missed', updated_at = now\(\), ended_at = now\(\)/);
});
