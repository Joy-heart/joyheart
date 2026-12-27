import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const migration = readFileSync(new URL("../supabase/migrations/20261227120000_fix_call_sfu_rpc_named_arguments.sql", import.meta.url), "utf8");
const controls = readFileSync(new URL("../components/messaging/LiveCallControls.tsx", import.meta.url), "utf8");
const conversationCalls = readFileSync(new URL("../app/api/conversations/[conversationId]/calls/route.ts", import.meta.url), "utf8");
const sfu = readFileSync(new URL("../app/api/calls/[sessionId]/sfu/route.ts", import.meta.url), "utf8");
const tracks = readFileSync(new URL("../app/api/calls/[sessionId]/sfu/tracks/route.ts", import.meta.url), "utf8");

test("call lifecycle public RPC wrappers expose the exact named parameters sent by server routes", () => {
  for (const [rpc, args] of [
    ["joyheart_server_transition_call_session", ["p_session_id", "p_actor_id", "p_status"]],
    ["joyheart_server_authorize_call_session", ["p_session_id", "p_actor_id"]],
    ["joyheart_server_heartbeat_call_session", ["p_session_id", "p_actor_id"]],
    ["joyheart_server_expire_call_session", ["p_session_id"]],
    ["joyheart_server_register_sfu_session", ["p_call_session_id", "p_actor_id", "p_provider_session_id"]],
    ["joyheart_server_get_own_sfu_session", ["p_call_session_id", "p_actor_id"]],
    ["joyheart_server_get_sfu_peer_session", ["p_call_session_id", "p_actor_id"]],
    ["joyheart_server_claim_sfu_session", ["p_call_session_id", "p_actor_id"]],
    ["joyheart_server_finalize_sfu_session", ["p_call_session_id", "p_actor_id", "p_claim_token", "p_provider_session_id"]],
    ["joyheart_server_release_sfu_session_claim", ["p_call_session_id", "p_actor_id", "p_claim_token"]],
    ["joyheart_server_claim_sfu_mutation", ["p_call_session_id", "p_actor_id", "p_existing_token"]],
    ["joyheart_server_release_sfu_mutation", ["p_call_session_id", "p_actor_id", "p_mutation_token"]],
  ] as const) {
    const escaped = rpc.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const declaration = migration.match(new RegExp("create function public\\." + escaped + "\\(([\\s\\S]*?)\\)"));
    assert.ok(declaration, rpc + " wrapper must be recreated");
    for (const arg of args) assert.match(declaration[1], new RegExp("\\b" + arg + "\\b"), rpc + " must name " + arg);
  }
});

test("server routes use the named SFU RPC arguments repaired by the migration", () => {
  for (const source of [conversationCalls, sfu, tracks, controls]) {
    assert.match(source, /joyheart_server_(?:transition_call_session|authorize_call_session|heartbeat_call_session|claim_sfu_session|finalize_sfu_session|get_own_sfu_session|get_sfu_peer_session|claim_sfu_mutation|release_sfu_mutation)/);
  }
  assert.match(migration, /notify pgrst, 'reload schema'/);
});

test("SFU RPCs remain service-role-only and the fix does not add broad table policies", () => {
  assert.match(migration, /from public, anon, authenticated/);
  assert.match(migration, /to service_role/);
  assert.doesNotMatch(migration, /create policy/i);
  assert.doesNotMatch(migration, /grant .* on public\.call_sfu_/i);
});

test("ringing call label identifies outgoing calls only by caller ID and incoming calls only by callee ID", () => {
  assert.match(controls, /const isOutgoingCall=Boolean\(currentUserId&&call\?\.caller_id===currentUserId\)/);
  assert.match(controls, /const isIncomingCall=Boolean\(currentUserId&&call\?\.callee_id===currentUserId\)/);
  assert.match(controls, /const callDirectionLabel=isOutgoingCall\?"Calling "\+otherName/);
  assert.match(controls, /isIncomingCall\?otherName\+" is calling you\."/);
  assert.match(controls, /call\.status==="ringing"\?callDirectionLabel/);
  assert.doesNotMatch(controls, /call\.caller_id===currentUserId\?"Calling "\+otherName[^:]*:otherName\+" is calling you/);
});
