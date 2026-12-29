import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const migration = readFileSync(new URL("../supabase/migrations/20261229100000_joyheart_call_sfu_retry_replacement_cleanup.sql", import.meta.url), "utf8");
const route = readFileSync(new URL("../app/api/calls/[sessionId]/sfu/route.ts", import.meta.url), "utf8");
const controls = readFileSync(new URL("../components/messaging/LiveCallControls.tsx", import.meta.url), "utf8");

test("SFU retry replacement requires an exact expected provider session locator", () => {
  assert.match(route, /replaceExisting === true/);
  assert.match(route, /expectedProviderSessionId/);
  assert.match(route, /p_replace_existing: replaceExisting/);
  assert.match(route, /p_expected_provider_session_id: replaceExisting \? expectedProviderSessionId : null/);
  assert.match(migration, /v_existing <> p_expected_provider_session_id/);
  assert.match(migration, /provider_session_id=v_previous/);
  assert.match(migration, /lease_expires_at > now\(\)/);
});

test("SFU retry keeps the prior attempt locator until the replacement is registered", () => {
  assert.match(controls, /const previousProviderSessionId=mediaSession\.current/);
  assert.match(controls, /replaceExisting:true,expectedProviderSessionId:previousProviderSessionId/);
  assert.match(controls, /mediaSession\.current=created\.sessionId/);
  assert.doesNotMatch(controls, /mediaSession\.current=null;busyNegotiating\.current=false/);
});

test("terminal call transitions clean subordinate SFU state without changing call state authority", () => {
  assert.match(migration, /after update of status on public\.call_sessions/);
  assert.match(migration, /new\.status in \('ended','missed','rejected'\)/);
  assert.match(migration, /delete from public\.call_sfu_session_reservations/);
  assert.match(migration, /delete from public\.call_sfu_mutation_locks/);
  assert.match(migration, /delete from public\.call_sfu_participant_sessions/);
  assert.doesNotMatch(migration, /create policy/i);
  assert.doesNotMatch(migration, /grant .* on public\.call_sfu_/i);
});

test("replacement RPCs remain service-role-only", () => {
  assert.match(migration, /grant execute on function private\.joyheart_server_claim_sfu_session\(uuid,uuid,boolean,text\)[\s\S]*?to service_role/);
  assert.match(migration, /grant execute on function public\.joyheart_server_claim_sfu_session\(uuid,uuid,boolean,text\)[\s\S]*?to service_role/);
  assert.match(migration, /grant execute on function private\\.joyheart_server_claim_sfu_session\\(uuid,uuid,boolean,text\\),[\\s\\S]*?private\\.joyheart_server_finalize_sfu_session\\(uuid,uuid,uuid,text,text\\) to service_role/);
  assert.match(migration, /grant execute on function public\\.joyheart_server_claim_sfu_session\\(uuid,uuid,boolean,text\\),[\\s\\S]*?public\\.joyheart_server_finalize_sfu_session\\(uuid,uuid,uuid,text,text\\) to service_role/);
});
