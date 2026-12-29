import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const migration = readFileSync(new URL("../supabase/migrations/20261229110000_joyheart_call_global_eligibility_and_ringing_timeout.sql", import.meta.url), "utf8");
const incoming = readFileSync(new URL("../app/api/calls/incoming/route.ts", import.meta.url), "utf8");
const conversation = readFileSync(new URL("../app/api/conversations/[conversationId]/calls/route.ts", import.meta.url), "utf8");

test("call creation revalidates the active matched pair and serializes both participants globally", () => {
  assert.match(migration, /private\.joyheart_server_voice_pair\(p_conversation_id,p_actor_id\)/);
  assert.match(migration, /joyheart-call-member:/);
  assert.match(migration, /pg_advisory_xact_lock/);
  assert.match(migration, /v_first/);
  assert.match(migration, /v_second/);
  assert.match(migration, /Revalidate the pair after waiting for locks/);
});

test("call creation prevents a member joining simultaneous calls in different conversations", () => {
  assert.match(migration, /s\.status in \('ringing','active'\)/);
  assert.match(migration, /s\.caller_id in \(p_actor_id,v_callee\) or s\.callee_id in \(p_actor_id,v_callee\)/);
  assert.match(migration, /Both participants must be globally free/);
});

test("call acceptance shares participant locks with invitation creation and rechecks global busy state", () => {
  const acceptance = readFileSync(new URL("../supabase/migrations/20261229120000_joyheart_call_acceptance_participant_lock.sql", import.meta.url), "utf8");
  assert.match(acceptance, /joyheart-call-member:/);
  const pairLockIndex = acceptance.indexOf("private.joyheart_server_voice_pair");
  const participantLockIndex = acceptance.indexOf("pg_advisory_xact_lock");
  assert.ok(pairLockIndex >= 0 && participantLockIndex > pairLockIndex, "pair lock must precede participant locks to avoid lock-order deadlocks");
  assert.match(acceptance, /pg_advisory_xact_lock/);
  assert.match(acceptance, /v_first/);
  assert.match(acceptance, /v_second/);
  assert.match(acceptance, /Revalidate the matched pair and call row after acquiring both locks/);
  assert.match(acceptance, /p_status='active' and exists/);
  assert.match(acceptance, /s\.status='ringing'[\s\S]*?interval '30 seconds'/);
  assert.match(acceptance, /s\.status='active'[\s\S]*?interval '2 minutes'/);
  assert.match(acceptance, /s\.id<>p_session_id/);
  assert.match(acceptance, /s\.status in \('ringing','active'\)/);
  assert.match(acceptance, /s\.id<>p_session_id/);
  assert.match(acceptance, /using errcode='23505'/);
  assert.doesNotMatch(acceptance, /create policy/i);
  assert.doesNotMatch(acceptance, /grant .* on public\.call_sessions/i);
});

test("call invitation attempts are rate limited per caller across conversations", () => {
  assert.match(migration, /s\.caller_id=p_actor_id/);
  assert.match(migration, /s\.created_at > now\(\)-interval '5 minutes'/);
  assert.match(migration, /if v_attempts >= 5 then/);
  assert.match(migration, /using errcode='P0001'/);
});

test("database creation, answer transition and expiry all enforce the 30-second ring window", () => {
  assert.match(migration, /s\.created_at < now\(\)-interval '30 seconds'/);
  assert.match(migration, /v_session\.created_at < now\(\)-interval '30 seconds'/);
  assert.match(migration, /and s\.created_at < now\(\)-interval '30 seconds'/);
  assert.match(incoming, /Date\.now\(\) - createdAt >= 30_000/);
  assert.match(conversation, /Date\.now\(\) - createdAt >= 30_000/);
});

test("call security remains server-side and does not add direct table access or policies", () => {
  assert.match(migration, /revoke all on function private\.joyheart_server_create_call_session/);
  assert.match(migration, /grant execute on function private\.joyheart_server_create_call_session[\s\S]*?to service_role/);
  assert.match(migration, /grant execute on function public\.joyheart_server_create_call_session[\s\S]*?to service_role/);
  assert.doesNotMatch(migration, /create policy/i);
  assert.doesNotMatch(migration, /grant .* on public\.call_sessions/i);
});
