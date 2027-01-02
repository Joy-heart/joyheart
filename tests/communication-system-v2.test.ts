import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { areCommunicationCallsAvailable } from "../app/lib/messaging/communication-call-availability.ts";

const migration = readFileSync(new URL("../supabase/migrations/20261220120000_joyheart_communication_system_v2_draft.sql", import.meta.url), "utf8");

test("calls stay disabled unless the server has the explicit flag and every signaling secret", () => {
  const complete = {
    JOYHEART_CALLS_ENABLED: "true",
    CLOUDFLARE_REALTIME_APP_ID: "app",
    CLOUDFLARE_REALTIME_APP_TOKEN: "token",
    TURN_TOKEN_ID: "turn-id",
    TURN_TOKEN: "turn-token",
  };
  assert.equal(areCommunicationCallsAvailable({}), false);
  assert.equal(areCommunicationCallsAvailable({ ...complete, JOYHEART_CALLS_ENABLED: "false" }), false);
  assert.equal(areCommunicationCallsAvailable({ ...complete, TURN_TOKEN: undefined }), false);
  assert.equal(areCommunicationCallsAvailable(complete), true);
});

test("V2 migration preserves the two-step reveal, restricted grants, and server-only storage model", () => {
  assert.match(migration, /private\.joyheart_member_in_active_conversation/);
  assert.match(migration, /private\.joyheart_active_conversation_pair/);
  assert.match(migration, /joyheart-private-voice-notes/);
  assert.match(migration, /joyheart_prepare_voice_note_upload/);
  assert.match(migration, /joyheart_authorize_voice_note/);
  assert.match(migration, /joyheart_delete_voice_note/);
  assert.match(migration, /private\.joyheart_prepare_voice_note_upload[\s\S]*from public, anon, authenticated, service_role/i);
  assert.match(migration, /public\.joyheart_prepare_voice_note_upload[\s\S]*from public, anon, authenticated, service_role/i);
  assert.match(migration, /public\.joyheart_authorize_voice_note[\s\S]*to authenticated/i);
  assert.doesNotMatch(migration, /create policy .*storage\.objects/i);
  assert.match(migration, /joyheart_lock_v2_conversation/);
  assert.match(migration, /revoke execute on function public\.joyheart_create_call_session[\s\S]*public\.joyheart_transition_call_session/);
  assert.match(migration, /bucket_id = 'joyheart-private-voice-notes' and name = v_note\.object_path/);
  assert.match(migration, /hashtextextended\(v_pair\.member_low::text \|\| ':' \|\| v_pair\.member_high::text, 481516\)/);
  assert.match(migration, /p_permission = 'none'[\s\S]*v_old = 'video' and p_permission in \('audio', 'video'\)/);
  assert.doesNotMatch(migration, /as \$ select \*/);
});

test("voice-note routes keep storage server-side and validate upload envelope", () => {
  const upload = readFileSync(new URL("../app/api/conversation-media/voice-notes/route.ts", import.meta.url), "utf8");
  const playback = readFileSync(new URL("../app/api/conversation-media/voice-notes/[id]/route.ts", import.meta.url), "utf8");
  assert.match(upload, /requireVoiceUser/);
  assert.match(upload, /voiceSameOrigin/);
  assert.match(upload, /validAudioSignature/);
  assert.match(upload, /VOICE_NOTE_MAX_BYTES/);
  assert.match(upload, /from "mediabunny"/);
  assert.match(upload, /getAudioTracks/);
  assert.match(upload, /getVideoTracks/);
  assert.match(upload, /computeDuration/);
  assert.match(upload, /VOICE_NOTE_MAX_DURATION_MS/);
  assert.match(upload, /p_actor_id: user\.id/);
  assert.match(upload, /joyheart_server_prepare_voice_note_upload/);
  assert.match(upload, /joyheart_server_complete_voice_note_upload/);
  assert.match(upload, /joyheart_server_abandon_voice_note_upload/);
  assert.match(upload, /upsert: false/);
  assert.match(upload, /VOICE_NOTE_UUID\.test\(conversationId\)/);
  assert.doesNotMatch(upload, /form\.get\(["']duration/);
  assert.doesNotMatch(upload, /createSignedUrl|NEXT_PUBLIC_SUPABASE_SERVICE_ROLE_KEY/);
  assert.match(playback, /origin !== request\.nextUrl\.origin/);
  assert.match(playback, /fetchSite !== "same-origin"/);
  assert.match(playback, /joyheart_authorize_voice_note/);
  assert.match(playback, /joyheart_authorize_voice_note_delete/);
  assert.match(playback, /joyheart_delete_voice_note/);
  assert.equal((playback.match(/try \{ session = await requireVoiceUser\(\); \}/g) || []).length, 2);
  assert.equal((playback.match(/catch \{ return voiceJsonError\("Please sign in again\."\, 401\); \}/g) || []).length, 2);
  assert.match(playback, /joyheart_delete_voice_note[\s\S]*?admin\.storage\.from\(VOICE_NOTE_BUCKET\)\.remove/);
  assert.match(playback, /Cache-Control.*no-store/);
  assert.match(playback, /catch \{\s*return voiceJsonError\("Voice notes are temporarily unavailable\.", 503\);\s*\}/);
  assert.match(playback, /catch \{\s*return voiceJsonError\("The voice note could not be removed right now\.", 503\);\s*\}/);
  assert.match(playback, /const bytes = await data\.arrayBuffer\(\);/);
  assert.doesNotMatch(upload + playback, /createSignedUrl|NEXT_PUBLIC_SUPABASE_SERVICE_ROLE_KEY/);
});


test("communication lounge is integrated additively without replacing existing conversation features", () => {
  const lounge = readFileSync(new URL("../components/messaging/CommunicationLounge.tsx", import.meta.url), "utf8");
  const client = readFileSync(new URL("../app/components/messaging/ConversationClient.tsx", import.meta.url), "utf8");
  const page = readFileSync(new URL("../app/messages/[conversationId]/page.tsx", import.meta.url), "utf8");
  const voicePlayback = readFileSync(new URL("../app/api/conversation-media/voice-notes/[id]/route.ts", import.meta.url), "utf8");
  const liveCallControls = readFileSync(new URL("../components/messaging/LiveCallControls.tsx", import.meta.url), "utf8");
  assert.match(lounge, /<OpeningActs/);
  assert.match(lounge, /<OpeningActs/);
  assert.match(lounge, /Private voice notes/);
  assert.match(lounge, /startRecording/);
  assert.match(lounge, /navigator\.mediaDevices\?\.getUserMedia/);
  assert.match(lounge, /MediaRecorder\.isTypeSupported/);
  assert.match(lounge, /MAX_RECORDING_MS = 120_000/);
  assert.match(lounge, /Stop and send/);
  assert.match(lounge, /Discard/);
  assert.match(lounge, /Recording is active/);
  assert.match(lounge, /stream\.getTracks\(\)\.forEach\(track=>track\.stop\(\)\)/);
  assert.match(lounge, /uploadVoiceNote/);
  assert.match(lounge, /voiceNotesAvailable/);
  assert.match(lounge, /disabled=\{closed\|\|voiceBusy\|\|!voiceNotesAvailable\}/);
  assert.match(lounge, /database update is not installed/);
  assert.match(lounge, /Voice-note service is unavailable until the database update is installed/);
  assert.match(voicePlayback, /joyheart_authorize_voice_note/);
  assert.match(lounge, /conversation-media\/voice-notes/);
  assert.match(lounge, /deleteVoiceNote/);
  assert.match(lounge, /preload="none"/);
  assert.doesNotMatch(lounge, /Calls require mutual permission|recipient gives permission by choosing Answer/);
  assert.match(liveCallControls, /call\.status===\"ringing\"&&call\.callee_id===currentUserId[\s\S]*>Answer<\/button>/);
  assert.doesNotMatch(lounge, /joyheart_set_call_permission|conversation_call_permissions/);
  assert.match(lounge, /if\(voiceBusy\)return/);
  assert.match(lounge, /You can still remove voice notes you sent/);
  assert.match(migration, /sender_id = \(select auth\.uid\(\)\)[\s\S]*joyheart_v2_can_access_conversation/);
  assert.match(page, /@\/app\/components\/messaging\/ConversationClient/);
  assert.match(client, /import CommunicationLounge from "@\/components\/messaging\/CommunicationLounge"/);
  assert.doesNotMatch(client, /<OpeningActs /);
  assert.match(client, /<CommunicationLounge voiceNotesExpanded=\{voiceNotesExpanded\} open=\{communicationOpen\} conversationId=\{conversationId\}/);\n  assert.match(client, /setVoiceNotesExpanded\(true\); setCommunicationOpen\(true\)/);\n  assert.match(lounge, /<details className="communication-accordion communication-voice-notes" open=\{voiceNotesExpanded\}>/);
  assert.doesNotMatch(migration, /prompt_rounds|prompt_responses|joyheart_begin_prompt_round|joyheart_submit_prompt_response/);
  assert.match(client, /joyheart_send_message/);
  assert.match(client, /toggleReaction/);
  assert.match(client, /noteTyping/);
  assert.match(client, /Their turn — give them time to reply/);
  assert.match(client, /Your turn — reply whenever you feel ready/);
  assert.match(client, /passWithKindness/);
  assert.match(client, /archivedAt: new Date\(\)\.toISOString\(\)/);
  assert.match(client, /No block or unmatch was made/);
  assert.match(client, /images\.some/);
});


test("voice-note cleanup and sender deletion still revoke access after a match closes", () => {
  const abandonStart = migration.indexOf("create or replace function private.joyheart_server_abandon_voice_note_upload(");
  const abandonEnd = migration.indexOf("$voice$;", abandonStart) + "$voice$;".length;
  const abandon = migration.slice(abandonStart, abandonEnd);
  assert.match(abandon, /sender_id=p_actor_id/);
  assert.match(abandon, /upload_complete=false/);
  assert.match(abandon, /for update/i);
  assert.doesNotMatch(abandon, /joyheart_server_voice_pair|joyheart_active_conversation_pair/);

  const deleteStart = migration.indexOf("create or replace function private.joyheart_delete_voice_note(");
  const deleteEnd = migration.indexOf("create or replace function public.joyheart_prepare_voice_note_upload", deleteStart);
  const deletion = migration.slice(deleteStart, deleteEnd);
  assert.match(deletion, /sender_id <> \(select auth\.uid\(\)\)/);
  assert.match(deletion, /for update/i);
  assert.match(deletion, /set deleted_at = now\(\)/);
  assert.doesNotMatch(deletion, /joyheart_lock_v2_conversation|joyheart_active_conversation_pair/);
});


test("live call discovery revalidates the active conversation pair on the server", () => {
  const route = readFileSync(new URL("../app/api/conversations/[conversationId]/calls/route.ts", import.meta.url), "utf8");
  const lifecycle = readFileSync(new URL("../supabase/migrations/20261222100000_joyheart_server_call_lifecycle.sql", import.meta.url), "utf8");
  assert.match(route, /joyheart_server_discover_call_session/);
  assert.doesNotMatch(route, /from\("call_sessions"\)/);
  assert.match(lifecycle, /create or replace function private\.joyheart_server_discover_call_session/);
  const discoveryStart = lifecycle.indexOf("create or replace function private.joyheart_server_discover_call_session");
  const discoveryEnd = lifecycle.indexOf("alter function private.joyheart_server_discover_call_session", discoveryStart);
  const discovery = lifecycle.slice(discoveryStart, discoveryEnd);
  assert.match(discovery, /language plpgsql volatile security definer/);
  assert.match(lifecycle, /private\.joyheart_server_voice_pair\(p_conversation_id, p_actor_id\)/);
  assert.match(lifecycle, /p_actor_id in \(s\.caller_id, s\.callee_id\)/);
  assert.match(lifecycle, /grant execute on function public\.joyheart_server_discover_call_session\(uuid,uuid\)[\s\S]*to service_role/);
});


test("SFU participant registration keeps one canonical provider session per member", () => {
  const migration = readFileSync(new URL("../supabase/migrations/20261222103000_joyheart_call_sfu_sessions.sql", import.meta.url), "utf8");
  const route = readFileSync(new URL("../app/api/calls/[sessionId]/sfu/route.ts", import.meta.url), "utf8");
  assert.match(migration, /on conflict\(call_session_id,user_id\) do nothing/);
  assert.match(migration, /own_provider_session_id text, peer_provider_session_id text/);
  assert.match(migration, /select own\.provider_session_id, peer\.provider_session_id/);
  assert.match(route, /registered\.own_provider_session_id/);
  assert.doesNotMatch(migration, /do update\s+set provider_session_id=excluded\.provider_session_id/);
});


test("live call media cleanup releases local capture on unmount without ending the server session", () => {
  const controls = readFileSync(new URL("../components/messaging/LiveCallControls.tsx", import.meta.url), "utf8");
  assert.match(controls, /const localStreamRef=useRef<MediaStream|null>\(null\)/);
  assert.match(controls, /localStreamRef\.current=stream;setLocalStream\(stream\)/);
  assert.match(controls, /peer\.current\?\.close\(\)/);
  assert.match(controls, /localStreamRef\.current\?\.getTracks\(\)\.forEach\(t=>t\.stop\(\)\)/);
  const cleanup = controls.slice(controls.indexOf("alive.current=true;"), controls.indexOf("const waitIce="));
  assert.doesNotMatch(cleanup, /fetch\(["']\/api\/calls\//);
  assert.doesNotMatch(cleanup, /keepalive:true/);
  assert.doesNotMatch(controls, /useEffect\(\(\)=>\(\)=>\{alive\.current=false;[\s\S]{0,200}?\},\[localStream\]\)/);
});


test("SFU readiness inspects active peer publications before initial and replacement subscriptions", () => {
  const route = readFileSync(new URL("../app/api/calls/[sessionId]/sfu/route.ts", import.meta.url), "utf8");
  const tracks = readFileSync(new URL("../app/api/calls/[sessionId]/sfu/tracks/route.ts", import.meta.url), "utf8");
  const controls = readFileSync(new URL("../components/messaging/LiveCallControls.tsx", import.meta.url), "utf8");
  assert.match(route, /"\/sessions\/" \+ encodeURIComponent\(peerSessionId\)/);
  assert.match(route, /track\.location === "local" && track\.status === "active"/);
  assert.match(route, /availableTracks/);
  assert.match(tracks, /body\.trackNames\.map\(\(trackName: "microphone" \| "camera"\)/);
  assert.match(controls, /publication\.availableTracks/);
  assert.match(controls, /if\(!ready\)await new Promise\(r=>setTimeout\(r,1800\)\)/);
  assert.equal((controls.match(/action:"subscribe"/g) || []).length, 2);
  assert.doesNotMatch(controls, /for\(let attempt=0;attempt<15&&!subscribed/);
});


test("SFU session creation is protected by an atomic participant reservation", () => {
  const route = readFileSync(new URL("../app/api/calls/[sessionId]/sfu/route.ts", import.meta.url), "utf8");
  const claim = route.indexOf('rpc("joyheart_server_claim_sfu_session"');
  const create = route.indexOf('"/sessions/new"');
  const finalize = route.indexOf('rpc("joyheart_server_finalize_sfu_session"');
  assert.ok(claim >= 0 && create > claim && finalize > create);
  assert.match(route, /claim_state === "ready"/);
  assert.match(route, /claim_state !== "claimed"/);
  assert.match(route, /p_claim_token: claim\.claim_token/);
  const migration = readFileSync(new URL("../supabase/migrations/20261222103000_joyheart_call_sfu_sessions.sql", import.meta.url), "utf8");
  assert.match(migration, /create table if not exists public\.call_sfu_session_reservations/);
  assert.match(migration, /lease_expires_at < now\(\)/);
  assert.match(migration, /create function private\.joyheart_server_claim_sfu_session/);
  assert.match(migration, /create function private\.joyheart_server_finalize_sfu_session/);
  const claimSql = migration.slice(migration.indexOf("create function private.joyheart_server_claim_sfu_session"), migration.indexOf("alter function private.joyheart_server_claim_sfu_session"));
  const finalizeSql = migration.slice(migration.indexOf("create function private.joyheart_server_finalize_sfu_session"), migration.indexOf("alter function private.joyheart_server_finalize_sfu_session"));
  assert.ok(claimSql.indexOf("pg_advisory_xact_lock") >= 0 && claimSql.indexOf("pg_advisory_xact_lock") < claimSql.indexOf("select s.provider_session_id"));
  assert.ok(finalizeSql.indexOf("pg_advisory_xact_lock") >= 0 && finalizeSql.indexOf("pg_advisory_xact_lock") < finalizeSql.indexOf("select r.reservation_token"));
  assert.match(migration, /private\.joyheart_server_claim_sfu_session\(uuid,uuid\)[\s\S]*?to service_role/);
  assert.match(migration, /create function private\.joyheart_server_release_sfu_session_claim/);
  const releaseSql = migration.slice(migration.indexOf("create function private.joyheart_server_release_sfu_session_claim"), migration.indexOf("alter function private.joyheart_server_release_sfu_session_claim"));
  assert.match(releaseSql, /pg_advisory_xact_lock/);
  assert.match(releaseSql, /v_call\.status <> 'active'/);
  assert.match(releaseSql, /p_actor_id not in \(v_call\.caller_id,v_call\.callee_id\)/);
  assert.match(releaseSql, /private\.joyheart_server_voice_pair/);
  assert.match(route, /joyheart_server_release_sfu_session_claim/);
  assert.match(route, /const releaseClaim = async \(\) =>/);
  const providerFailure = route.slice(route.indexOf("let created:"), route.indexOf('rpc("joyheart_server_finalize_sfu_session"'));
  assert.match(providerFailure, /Keep the lease rather than risk allocating a duplicate/);
  assert.doesNotMatch(providerFailure, /releaseClaim\(\)/);
  const finalizeFailure = route.slice(route.indexOf('rpc("joyheart_server_finalize_sfu_session"'));
  assert.match(finalizeFailure, /Keep the lease until expiry/);
  assert.doesNotMatch(finalizeFailure.slice(0, finalizeFailure.indexOf("const registered")), /releaseClaim\(\)/);
});


test("Cloudflare SFU session creation sends POST without a request body", () => {
  const route = readFileSync(new URL("../app/api/calls/[sessionId]/sfu/route.ts", import.meta.url), "utf8");
  assert.match(route, /cloudflareSfuRequest<\{ sessionId\?: string \}>\("\/sessions\/new", \{\s*method: "POST",\s*\}\)/);
  assert.doesNotMatch(route, /"\/sessions\/new"[\s\S]{0,100}body:/);
});


test("server call creation serializes concurrent invitations with the member-pair lock", () => {
  const migration = readFileSync(new URL("../supabase/migrations/20261222100000_joyheart_server_call_lifecycle.sql", import.meta.url), "utf8");
  const start = migration.indexOf("create or replace function private.joyheart_server_create_call_session");
  const end = migration.indexOf("alter function private.joyheart_server_create_call_session", start);
  const create = migration.slice(start, end);
  const lock = create.indexOf("pg_advisory_xact_lock");
  const activeCheck = create.indexOf("status in ('ringing', 'active')");
  const insert = create.indexOf("insert into public.call_sessions");
  assert.ok(lock >= 0 && activeCheck > lock && insert > activeCheck);
  assert.match(create, /hashtextextended\(v_pair\.member_low::text \|\| ':' \|\| v_pair\.member_high::text, 481516\)/);
});


test("SFU publication response does not expose the peer provider session locator", () => {
  const route = readFileSync(new URL("../app/api/calls/[sessionId]/sfu/tracks/route.ts", import.meta.url), "utf8");
  assert.doesNotMatch(route, /peerSessionId:\s*access\.peerSessionId/);
});


test("failed live media connection releases local media but preserves the accepted call for retry", () => {
  const controls = readFileSync(new URL("../components/messaging/LiveCallControls.tsx", import.meta.url), "utf8");
  assert.ok(controls.includes('pc.connectionState==="failed"') && controls.includes("stopMedia()"));
  assert.ok(!controls.includes('pc.connectionState==="failed"){setStatus("The media connection failed. The call has been ended.")'));
  assert.match(controls, /Your call is still open/);
  assert.match(controls, /Retry connection/);
  assert.ok(controls.includes('pc.connectionState==="disconnected"') && controls.includes("Connection interrupted"));
});


test("live call stopMedia callback stays stable when local stream state changes", () => {
  const controls = readFileSync(new URL("../components/messaging/LiveCallControls.tsx", import.meta.url), "utf8");
  assert.match(controls, /const stopMedia=useCallback\(\(\)=>\{[\s\S]*?setCameraOn\(true\);setCameraFacing\("user"\);\s*\},\[\]\);/);
});


test("SFU session creation does not expose peer locators or share a connection across tabs", () => {
  const route = readFileSync(new URL("../app/api/calls/[sessionId]/sfu/route.ts", import.meta.url), "utf8");
  const controls = readFileSync(new URL("../components/messaging/LiveCallControls.tsx", import.meta.url), "utf8");
  assert.match(route, /sessionId: registered\.own_provider_session_id/);
  assert.doesNotMatch(route, /peerSessionId:\s*registered\.peer_provider_session_id/);
  assert.match(route, /claim_state === "ready"[\s\S]*?another tab or device/);
  assert.match(controls, /Your call is still open/);
});


test("Cloudflare SFU mutations are serialized across tabs with expiring server leases", () => {
  const migration = readFileSync(new URL("../supabase/migrations/20261222103000_joyheart_call_sfu_sessions.sql", import.meta.url), "utf8");
  const tracks = readFileSync(new URL("../app/api/calls/[sessionId]/sfu/tracks/route.ts", import.meta.url), "utf8");
  const renegotiate = readFileSync(new URL("../app/api/calls/[sessionId]/sfu/renegotiate/route.ts", import.meta.url), "utf8");
  const complete = readFileSync(new URL("../app/api/calls/[sessionId]/sfu/complete/route.ts", import.meta.url), "utf8");
  assert.match(migration, /create table if not exists public\.call_sfu_mutation_locks/);
  assert.match(migration, /lease_expires_at < now\(\)/);
  assert.match(migration, /now\(\)\+interval '90 seconds'/);
  const claimStart = migration.indexOf("create function private.joyheart_server_claim_sfu_mutation");
  const claimEnd = migration.indexOf("alter function private.joyheart_server_claim_sfu_mutation", claimStart);
  const claim = migration.slice(claimStart, claimEnd);
  assert.match(claim, /pg_advisory_xact_lock/);
  assert.match(claim, /private\.joyheart_server_voice_pair/);
  assert.match(claim, /v_call\.status <> 'active'/);
  const releaseStart = migration.indexOf("create function private.joyheart_server_release_sfu_mutation");
  const releaseEnd = migration.indexOf("alter function private.joyheart_server_release_sfu_mutation", releaseStart);
  assert.match(migration.slice(releaseStart, releaseEnd), /pg_advisory_xact_lock/);
  assert.match(migration, /grant execute on function public\.joyheart_server_claim_sfu_mutation\(uuid,uuid,uuid\),[\s\S]*to service_role/);
  const routeClaims: Array<[string, string]> = [
    [tracks, "claimMutation(access.admin"],
    [renegotiate, 'rpc("joyheart_server_claim_sfu_mutation"'],
  ];
  for (const [route, claimMarker] of routeClaims) {
    const claim = route.indexOf(claimMarker);
    const provider = route.indexOf("cloudflareSfuRequest<", claim);
    assert.ok(claim >= 0 && provider > claim);
    assert.match(route, /Another media change is already running/);
  }
  assert.match(complete, /joyheart_server_release_sfu_mutation/);
  assert.match(renegotiate, /p_existing_token: mutationToken/);
  assert.match(renegotiate, /p_mutation_token: token/);
});


test("SFU subscription holds the participant mutation lease through SDP renegotiation", () => {
  const tracks = readFileSync(new URL("../app/api/calls/[sessionId]/sfu/tracks/route.ts", import.meta.url), "utf8");
  const renegotiate = readFileSync(new URL("../app/api/calls/[sessionId]/sfu/renegotiate/route.ts", import.meta.url), "utf8");
  const controls = readFileSync(new URL("../components/messaging/LiveCallControls.tsx", import.meta.url), "utf8");
  const complete = readFileSync(new URL("../app/api/calls/[sessionId]/sfu/complete/route.ts", import.meta.url), "utf8");
  const subscribeStart = tracks.indexOf('if (body.action === "subscribe")');
  const subscribeEnd = tracks.indexOf('return voiceJsonError("Unknown media operation."', subscribeStart);
  const subscribe = tracks.slice(subscribeStart, subscribeEnd);
  assert.match(subscribe, /return Response\.json\(\{ ok: true, \.\.\.result, mutationToken \}/);
  assert.match(subscribe, /if \(!validDescription\([\s\S]*?await releaseMutation\(\)/);
  assert.match(subscribe, /\/\/ Keep the lease across the follow-up SDP renegotiation request\.[\s\S]*?return Response\.json\(\{ ok: true, \.\.\.result, mutationToken \}/);
  assert.match(renegotiate, /p_existing_token: mutationToken/);
  assert.match(renegotiate, /joyheart_server_release_sfu_mutation/);
  assert.match(controls, /mutationToken:received\.mutationToken/);
  assert.match(complete, /p_mutation_token: body\.mutationToken/);
  assert.match(controls, /pendingMutationToken=published\.mutationToken/);
  assert.match(controls, /\/sfu\/complete","POST",\{mutationToken:pendingMutationToken\}/);
  assert.match(controls, /if\(pendingMutationToken\)[\s\S]*?\/sfu\/complete","POST",\{mutationToken:token\}/);
  const migration = readFileSync(new URL("../supabase/migrations/20261222103000_joyheart_call_sfu_sessions.sql", import.meta.url), "utf8");
  assert.match(migration, /p_existing_token uuid default null/);
  assert.match(migration, /lock_token=p_existing_token and lease_expires_at > now\(\)/);
});


test("SFU track and renegotiation routes use protected RPCs for own-session lookup", () => {
  const tracks = readFileSync(new URL("../app/api/calls/[sessionId]/sfu/tracks/route.ts", import.meta.url), "utf8");
  const renegotiate = readFileSync(new URL("../app/api/calls/[sessionId]/sfu/renegotiate/route.ts", import.meta.url), "utf8");
  for (const route of [tracks, renegotiate]) {
    assert.match(route, /joyheart_server_get_own_sfu_session/);
    assert.doesNotMatch(route, /\.from\(["']call_sfu_participant_sessions["']\)/);
    assert.match(route, /own_provider_session_id/);
  }
});


test("live call setup is invalidated when the call ends during asynchronous media setup", () => {
  const controls = readFileSync(new URL("../components/messaging/LiveCallControls.tsx", import.meta.url), "utf8");
  assert.match(controls, /const connectionGeneration=useRef\(0\)/);
  assert.match(controls, /connectionGeneration\.current\+\+/);
  assert.match(controls, /const isCurrent=\(\)=>alive\.current&&connectionGeneration\.current===generation/);
  assert.match(controls, /await api\("\/api\/calls\/".*?\/ice"\);ensureCurrent\(\)/);
  assert.ok(controls.includes("\"/sfu\",\"POST\",previousProviderSessionId"));
  assert.match(controls, /\/sfu\/tracks","POST",\{action:"publish"[\s\S]*?ensureCurrent\(\)/);
  assert.match(controls, /\/sfu\/renegotiate","PUT"[\s\S]*?ensureCurrent\(\)/);
  assert.match(controls, /if\(isCurrent\(\)\)\{stopMedia\(\)/);
  assert.match(controls, /else\{if\(busyNegotiating\.current\|\|peer\.current\|\|localStreamRef\.current\)stopMedia\(\);\}/);
});


test("call API does not allow clients to mark invitations missed", () => {
  const route = readFileSync(new URL("../app/api/calls/[sessionId]/route.ts", import.meta.url), "utf8");
  assert.match(route, /!\["active", "rejected", "ended"\]\.includes\(String\(body\.status\)\)/);
  assert.doesNotMatch(route, /!\["active", "rejected", "ended", "missed"\]/);
});


test("live call polling ignores responses from older overlapping refresh requests", () => {
  const controls = readFileSync(new URL("../components/messaging/LiveCallControls.tsx", import.meta.url), "utf8");
  assert.match(controls, /const refreshGeneration=useRef\(0\)/);
  assert.match(controls, /const generation=\+\+refreshGeneration\.current/);
  assert.ok(controls.includes("const candidate=data?.call??null"));
  assert.ok(controls.includes("candidate.conversation_id===conversationId"));
  assert.ok(controls.includes("if(!discovered){setStatus(\"\");}else{setStatus(terminal?"));
  assert.match(controls, /const terminal=discovered&&\["ended","missed","rejected"\]\.includes\(discovered\.status\);setCall\(terminal\?null:discovered\)/);
  assert.match(controls, /refreshGeneration\.current\+\+;connectionGeneration\.current\+\+/);
  assert.match(controls, /Your session has expired\. Sign in again to use calls\./);
  assert.match(controls, /Call access is not currently permitted for this conversation\./);
  assert.match(controls, /error\.status===404\)setStatus\(\"\"\)/);
  assert.doesNotMatch(controls, /No active call is available right now\./);
});


test("live call JSON endpoints enforce a bounded request body before parsing", () => {
  const helper = readFileSync(new URL("../app/lib/messaging/voice-note-server.ts", import.meta.url), "utf8");
  assert.match(helper, /voiceReadJsonBody\(request: NextRequest, maxBytes = 128 \* 1024\)/);
  assert.match(helper, /Number\(declaredLength\) > maxBytes/);
  assert.match(helper, /total > maxBytes/);
  assert.match(helper, /reader\.cancel\(\)/);
  assert.match(helper, /TextDecoder\("utf-8", \{ fatal: true \}\)/);
  for (const file of [
    "../app/api/calls/[sessionId]/route.ts",
    "../app/api/conversations/[conversationId]/calls/route.ts",
    "../app/api/calls/[sessionId]/sfu/tracks/route.ts",
    "../app/api/calls/[sessionId]/sfu/renegotiate/route.ts",
  ]) {
    const route = readFileSync(new URL(file, import.meta.url), "utf8");
    assert.match(route, /voiceReadJsonBody\(request\)/);
    assert.doesNotMatch(route, /request\.json\(\)/);
  }
});


test("conversation header exposes direct audio and video call actions", () => {
  const conversation = readFileSync(new URL("../app/components/messaging/ConversationClient.tsx", import.meta.url), "utf8");
  const lounge = readFileSync(new URL("../components/messaging/CommunicationLounge.tsx", import.meta.url), "utf8");
  const controls = readFileSync(new URL("../components/messaging/LiveCallControls.tsx", import.meta.url), "utf8");
  assert.match(conversation, /aria-label="Start audio call"/);
  assert.match(conversation, /aria-label="Start video call"/);
  assert.match(conversation, /setCallRequest\(\{ type: "audio"/);
  assert.match(conversation, /setCallRequest\(\{ type: "video"/);
  assert.match(lounge, /callRequest=\{callRequest\}/);
  assert.match(controls, /handledCallRequest\.current===callRequest\.id/);
  assert.match(controls, /void start\(callRequest\.type\)/);
});


test("incoming call polling stays mounted while the connection lounge is collapsed", () => {
  const conversation = readFileSync(new URL("../app/components/messaging/ConversationClient.tsx", import.meta.url), "utf8");
  const lounge = readFileSync(new URL("../components/messaging/CommunicationLounge.tsx", import.meta.url), "utf8");
  const controls = readFileSync(new URL("../components/messaging/LiveCallControls.tsx", import.meta.url), "utf8");
  assert.match(conversation, /<CommunicationLounge voiceNotesExpanded=\{voiceNotesExpanded\} open=\{communicationOpen\}/);
  assert.doesNotMatch(conversation, /\{communicationOpen \? <CommunicationLounge/);
  assert.match(lounge, /<LiveCallControls open=\{open\}/);
  assert.match(controls, /setInterval\(\(\)=>void refresh\(\),2500\)/);
  assert.match(controls, /if\(!open&&!call\)return null/);
});


test("video calls support front and rear camera switching without replacing the peer connection", () => {
  const controls = readFileSync(new URL("../components/messaging/LiveCallControls.tsx", import.meta.url), "utf8");
  assert.match(controls, /cameraFacing==="user"\?"environment":"user"/);
  assert.match(controls, /sender\.replaceTrack\(nextTrack\)/);
  assert.match(controls, /Switch camera/);
  assert.match(controls, /nextTrack\.enabled=cameraOn/);
});


test("active calls heartbeat and stale sessions fail closed", () => {
  const controls = readFileSync(new URL("../components/messaging/LiveCallControls.tsx", import.meta.url), "utf8");
  const heartbeatRoute = readFileSync(new URL("../app/api/calls/[sessionId]/heartbeat/route.ts", import.meta.url), "utf8");
  const lifecycle = readFileSync(new URL("../supabase/migrations/20261222110000_joyheart_end_calls_on_consent_withdrawal.sql", import.meta.url), "utf8");
  const discovery = readFileSync(new URL("../app/api/conversations/[conversationId]/calls/route.ts", import.meta.url), "utf8");
  assert.match(controls, /\/heartbeat","POST",\{\}/);
  assert.match(controls, /setInterval\(beat,25_000\)/);
  assert.match(heartbeatRoute, /joyheart_server_heartbeat_call_session/);
  assert.match(lifecycle, /p_session_id uuid,[\s\S]*p_actor_id uuid[\s\S]*returns boolean/);
  assert.match(lifecycle, /updated_at < now\(\) - interval '2 minutes'/);
  assert.match(discovery, /Date\.now\(\) - lastHeartbeat >= 120_000/);
  assert.match(discovery, /joyheart_server_transition_call_session/);
  assert.match(discovery, /p_status: "ended"/);
  assert.match(discovery, /endedSession\.status !== "ended"/);
});

test("failed local SFU setup releases the publish mutation lease", () => {
  const controls = readFileSync(new URL("../components/messaging/LiveCallControls.tsx", import.meta.url), "utf8");
  assert.match(controls, /let pendingMutationToken:string\|null=null/);
  assert.match(controls, /pendingMutationToken=published\.mutationToken/);
  assert.match(controls, /sfu\/complete","POST",\{mutationToken:token\}/);
  assert.match(controls, /pendingMutationToken=null;ensureCurrent\(\)/);
});


test("component unmount and remote track loss preserve the authoritative call during SFU recovery", () => {
  const controls = readFileSync(new URL("../components/messaging/LiveCallControls.tsx", import.meta.url), "utf8");
  const cleanup = controls.slice(controls.indexOf("alive.current=true;"), controls.indexOf("const waitIce="));
  assert.doesNotMatch(cleanup, /fetch\(["']\/api\/calls\//);
  assert.match(controls, /incoming\.addTrack\(e\.track\)[\s\S]*?e\.track\.onended/);
  assert.match(controls, /e\.track\.onended=\(\)=>/);
  assert.match(controls, /The other member\x27s media connection changed\. Reconnecting/);
  assert.doesNotMatch(controls, /remaining\.length===0&&isCurrent\(\)/);
});


test("repeated call invitations are rate limited server-side", () => {
  const lifecycle = readFileSync(new URL("../supabase/migrations/20261222110000_joyheart_end_calls_on_consent_withdrawal.sql", import.meta.url), "utf8");
  const route = readFileSync(new URL("../app/api/conversations/[conversationId]/calls/route.ts", import.meta.url), "utf8");
  assert.match(lifecycle, /count\(\*\)[\s\S]*created_at > now\(\) - interval '5 minutes'[\s\S]*>= 5/);
  assert.match(route, /error\.code === "P0001"[\s\S]*429/);
});


test("conversation preference guard uses SQL COALESCE syntax and preserves owner and value checks", () => {
  const repair = readFileSync(new URL("../supabase/migrations/20261224064238_fix_conversation_prefs_guard_coalesce.sql", import.meta.url), "utf8");
  assert.match(repair, /new\.list_label\s*:=\s*nullif\(pg_catalog\.btrim\(coalesce\(new\.list_label,\s*''\)\),\s*''\)/i);
  assert.doesNotMatch(repair, /pg_catalog\.coalesce\s*\(/i);
  assert.match(repair, /new\.user_id\s+is distinct from auth\.uid\(\)/i);
  assert.match(repair, /JOYHEART_CONVERSATION_UNAVAILABLE/);
  assert.match(repair, /JOYHEART_LIST_LABEL/);
  assert.match(repair, /grant execute on function private\.joyheart_guard_conversation_prefs\(\) to authenticated/i);
});

test("mobile connection tools stay compact and leave the message composer available", () => {
  const styles = readFileSync(new URL("../app/globals.css", import.meta.url), "utf8");
  const compact = styles.slice(styles.lastIndexOf("/* Mobile conversation layout:"));
  assert.match(compact, /max-height:\s*min\(28dvh,\s*220px\)/);
  assert.match(compact, /max-height:\s*min\(28dvh,\s*210px\)/);
  assert.match(compact, /\.chat-messages\s*\{[\s\S]*?flex:\s*1 1 auto/);
  assert.match(compact, /\.communication-call-media/);
  assert.match(compact, /position:\s*static/);
  assert.match(compact, /inset:\s*auto/);
});


test("chat presence refreshes on sync, join and leave, and disabled calls explain the actual state", () => {
  const conversation = readFileSync(new URL("../app/components/messaging/ConversationClient.tsx", import.meta.url), "utf8");
  const controls = readFileSync(new URL("../components/messaging/LiveCallControls.tsx", import.meta.url), "utf8");
  assert.match(conversation, /event: "sync"[\s\S]*event: "join"[\s\S]*event: "leave"/);
  assert.match(controls, /error\.status===503\)setStatus\("Live calling is not enabled right now\. You can keep messaging\."\)/);
});


test("inactive call availability stays out of the chat until call controls are opened", () => {
  const controls = readFileSync(new URL("../components/messaging/LiveCallControls.tsx", import.meta.url), "utf8");
  const styles = readFileSync(new URL("../app/globals.css", import.meta.url), "utf8");
  assert.match(controls, /if\(!open&&!call\)return null/);
  assert.match(styles, /grid-template-areas:[\s\S]*"input voice photo send"/);
  assert.match(styles, /\.chat-compose \.chat-voice-open\s*\{\s*grid-area:\s*voice/);
  assert.match(styles, /\.chat-compose \.chat-image-picker\s*\{\s*grid-area:\s*photo/);
  assert.match(styles, /\.chat-compose textarea[\s\S]*min-height:\s*42px/);
});


test("JoyHeart conversation uses distinct message bubbles and a unified mobile composer", () => {
  const styles = readFileSync(new URL("../app/globals.css", import.meta.url), "utf8");
  assert.match(styles, /\.chat-bubble\.mine[\s\S]*background:\s*#f9e6ed/);
  assert.match(styles, /\.chat-row\.mine \.chat-stack/);
  assert.match(styles, /\.chat-compose textarea[\s\S]*border:\s*0/);
  assert.match(styles, /\.chat-compose \.chat-send-button[\s\S]*border-radius:\s*50%/);
});


test("chat overlays cannot cover the composer and sent bubbles align to the right", () => {
  const styles = readFileSync(new URL("../app/globals.css", import.meta.url), "utf8");
  const safeguards = styles.slice(styles.lastIndexOf("/* Mobile conversation layout:"));
  assert.match(safeguards, /\.chat-row\.mine\s*\{[\s\S]*justify-content:\s*flex-end\s*!important/);
  assert.match(safeguards, /\.chat-row\.mine \.chat-stack\s*\{[\s\S]*margin-left:\s*auto/);
  assert.match(safeguards, /\.chat-main-column > \.communication-lounge[\s\S]*position:\s*static\s*!important/);
  assert.match(safeguards, /body:has\(\.chat-layout\) \.joyheart-notices \.pwa-install-banner\s*\{[\s\S]*display:\s*none\s*!important/);
  assert.match(safeguards, /\.chat-compose\s*\{[\s\S]*z-index:\s*6/);
});


test("mobile chat keeps cookie consent controls compact and accessible", () => {
  const styles = readFileSync(new URL("../app/globals.css", import.meta.url), "utf8");
  const consent = styles.slice(styles.lastIndexOf("/* Keep cookie choices available"));
  assert.match(consent, /body:has\(\.chat-layout\) \.joyheart-notices:has\(\.jh-consent\)/);
  assert.match(consent, /max-height:\s*min\(112px,\s*18dvh\)/);
  assert.match(consent, /\.jh-consent-actions button[\s\S]*min-height:\s*30px/);
  assert.match(consent, /\.jh-consent-options[\s\S]*overflow:\s*auto/);
});


test("mobile composer reserves a dedicated gallery slot when photo attachments exist", () => {
  const conversation = readFileSync(new URL("../app/components/messaging/ConversationClient.tsx", import.meta.url), "utf8");
  const styles = readFileSync(new URL("../app/globals.css", import.meta.url), "utf8");
  assert.match(conversation, /className="[^"]*\bchat-gallery-button\b[^"]*"/);
  assert.match(styles, /\.chat-compose:has\(\.chat-gallery-button\)[\s\S]*"input voice photo gallery send"/);
  assert.match(styles, /\.chat-compose \.chat-gallery-button\s*\{\s*grid-area:\s*gallery/);
});


test("answer-to-accept invitations do not depend on legacy permission rows", () => {
  const migration = readFileSync(new URL("../supabase/migrations/20261224120000_joyheart_call_invitation_answer_consent.sql", import.meta.url), "utf8");
  const controls = readFileSync(new URL("../components/messaging/LiveCallControls.tsx", import.meta.url), "utf8");
  const route = readFileSync(new URL("../app/api/conversations/[conversationId]/calls/route.ts", import.meta.url), "utf8");
  const createStart = migration.indexOf("create or replace function private.joyheart_server_create_call_session");
  const createEnd = migration.indexOf("alter function private.joyheart_server_create_call_session", createStart);
  const create = migration.slice(createStart, createEnd);
  const transitionStart = migration.indexOf("create or replace function private.joyheart_server_transition_call_session");
  const transitionEnd = migration.indexOf("alter function private.joyheart_server_transition_call_session", transitionStart);
  const transition = migration.slice(transitionStart, transitionEnd);
  assert.match(create, /v_pair\.member_low/);
  assert.match(create, /v_pair\.member_high/);
  assert.doesNotMatch(migration, /conversation_call_permissions|joyheart_set_call_permission/);
  assert.doesNotMatch(transition, /Call consent is no longer active/);
  assert.match(transition, /Only the invited member can answer or decline the call/);
  assert.match(controls, /disabled=\{closed\|\|busy\|\|!!call\}/);
  assert.doesNotMatch(controls, /Both members must allow this call type|Call permission is not enabled by both members/);
  assert.match(route, /The call invitation could not be created \(database/);
  assert.match(route, /This conversation is no longer available for calls/);
});


test("call readiness permits direct same-site navigation but rejects explicit cross-origin requests", () => {
  const route = readFileSync(new URL("../app/api/calls/readiness/route.ts", import.meta.url), "utf8");
  assert.match(route, /origin !== null && origin !== request\.nextUrl\.origin/);
  assert.match(route, /fetchSite === "cross-site"/);
  assert.match(route, /fetchSite === "cross-origin"/);
  assert.doesNotMatch(route, /origin === null && fetchSite !== "same-origin"/);
});
