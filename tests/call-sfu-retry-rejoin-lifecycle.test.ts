import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const migration = readFileSync(new URL("../supabase/migrations/20261229100000_joyheart_call_sfu_retry_replacement_cleanup.sql", import.meta.url), "utf8");
const snapshotArgumentFix = readFileSync(new URL("../supabase/migrations/20261229130000_joyheart_sfu_peer_snapshot_rpc_argument_names.sql", import.meta.url), "utf8");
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
  assert.match(migration, /grant execute on function private\.joyheart_server_claim_sfu_session\(uuid,uuid,boolean,text\),[\s\S]*?private\.joyheart_server_finalize_sfu_session\(uuid,uuid,uuid,text,text\) to service_role/);
  assert.match(migration, /grant execute on function public\.joyheart_server_claim_sfu_session\(uuid,uuid,boolean,text\),[\s\S]*?public\.joyheart_server_finalize_sfu_session\(uuid,uuid,uuid,text,text\) to service_role/);
});


const peerVersionMigration = migration;
const sfuRoute = route;

test("peer SFU locator and version are read atomically through a service-role RPC", () => {
  assert.match(peerVersionMigration, /joyheart_server_get_sfu_peer_session_snapshot/);
  assert.match(peerVersionMigration, /returns table\(peer_provider_session_id text,peer_session_updated_at timestamptz\)/);
  assert.match(peerVersionMigration, /grant execute on function public\.joyheart_server_get_sfu_peer_session_snapshot\(uuid,uuid\)[\s\S]*?to service_role/);
  assert.match(sfuRoute, /joyheart_server_get_sfu_peer_session_snapshot/);
  assert.match(sfuRoute, /peerSessionVersion/);
  assert.match(sfuRoute, /searchParams\.get\("since"\)/);
  assert.match(sfuRoute, /unchanged: true/);
  assert.match(controls, /"\?since="\+encodeURIComponent\(currentVersion\)/);
  assert.doesNotMatch(sfuRoute, /joyheart_server_get_sfu_peer_session\(uuid,uuid\)[\s\S]*?joyheart_server_get_sfu_peer_session_version/);
  assert.doesNotMatch(sfuRoute, /peerSessionVersion[^\n]*peer_provider_session_id/);
});

test("an ended remote track does not end the authoritative call during SFU replacement", () => {
  assert.match(controls, /The other member's media connection changed\. Reconnecting/);
  assert.match(controls, /peerSessionWatchTimer\.current=setInterval/);
  assert.match(controls, /nextVersion===peerSessionVersion\.current/);
  assert.match(controls, /action:"subscribe",trackNames:names/);
  assert.match(controls, /"\/sfu\/renegotiate","PUT"/);
  assert.doesNotMatch(controls, /e\.track\.onended=\(\)=>\{[\s\S]{0,500}status:"ended"/);
});


test("unchanged peer-session polls return before contacting the Cloudflare SFU", () => {
  const providerLookup = sfuRoute.indexOf('const snapshot = await cloudflareSfuRequest');
  const unchangedCheck = sfuRoute.indexOf('if (since && peerSessionVersion && since === peerSessionVersion)');
  const response = sfuRoute.indexOf('return Response.json({ ok: true, unchanged: true, peerSessionVersion }');
  assert.ok(unchangedCheck >= 0 && response > unchangedCheck);
  assert.ok(providerLookup > response);
  assert.doesNotMatch(sfuRoute.slice(unchangedCheck, providerLookup), /cloudflareSfuRequest\(/);
});

test("peer SFU provider locator remains server-side in the browser response", () => {
  const getStart = sfuRoute.indexOf('export async function GET');
  const getEnd = sfuRoute.indexOf('\n}', getStart);
  const getHandler = sfuRoute.slice(getStart, getEnd);
  assert.match(getHandler, /peer_provider_session_id/);
  assert.match(getHandler, /availableTracks/);
  assert.doesNotMatch(getHandler, /Response\.json\(\{[^}]*peer_provider_session_id/);
  assert.match(getHandler, /peerSessionVersion/);
});

test("public peer snapshot RPC exposes named PostgREST arguments", () => {
  assert.match(snapshotArgumentFix, /function public\\.joyheart_server_get_sfu_peer_session_snapshot\\(\\s*p_call_session_id uuid,\\s*p_actor_id uuid\\s*\\)/);
  assert.match(snapshotArgumentFix, /select \\*\\s*from private\\.joyheart_server_get_sfu_peer_session_snapshot\\(\\s*p_call_session_id,\\s*p_actor_id\\s*\\)/);
  assert.match(snapshotArgumentFix, /revoke all on function public\\.joyheart_server_get_sfu_peer_session_snapshot\\(uuid,uuid\\)[\\s\\S]*?from public,anon,authenticated,service_role/);
  assert.match(snapshotArgumentFix, /grant execute on function public\\.joyheart_server_get_sfu_peer_session_snapshot\\(uuid,uuid\\)[\\s\\S]*?to service_role/);
  assert.match(snapshotArgumentFix, /notify pgrst,'reload schema'/);
});
