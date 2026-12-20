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
  assert.match(migration, /prompt_responses_two_step_read/);
  assert.match(migration, /prompt_responses\.sender_id = \(select auth\.uid\(\)\)/);
  assert.match(migration, /private\.joyheart_prompt_round_both_submitted/);
  assert.match(migration, /revoke all on table public\.prompt_rounds[\s\S]*from public, anon, authenticated/i);
  assert.match(migration, /joyheart-private-voice-notes/);
  assert.match(migration, /joyheart_prepare_voice_note_upload/);
  assert.match(migration, /joyheart_authorize_voice_note/);
  assert.match(migration, /joyheart_delete_voice_note/);
  assert.match(migration, /private\.joyheart_prepare_voice_note_upload[\s\S]*from public, anon, authenticated, service_role/i);
  assert.match(migration, /public\.joyheart_prepare_voice_note_upload[\s\S]*from public, anon, authenticated, service_role/i);
  assert.match(migration, /public\.joyheart_authorize_voice_note[\s\S]*to authenticated/i);
  assert.doesNotMatch(migration, /create policy .*storage\.objects/i);
  assert.match(migration, /joyheart_lock_v2_conversation/);
  const beginStart = migration.indexOf("create or replace function private.joyheart_begin_prompt_round");
  const beginEnd = migration.indexOf("$;", beginStart) + 3;
  const beginRound = migration.slice(beginStart, beginEnd);
  assert.match(beginRound, /where match_id = v_pair\.match_id and status = 'answering'[\s\S]*?for update/);
  assert.match(beginRound, /if v_id is not null then\s+return v_id;/);
  assert.doesNotMatch(beginRound, /update public\.prompt_rounds set status = 'skipped'/);
  assert.match(migration, /revoke execute on function public\.joyheart_create_call_session[\s\S]*public\.joyheart_transition_call_session/);
  assert.match(migration, /bucket_id = 'joyheart-private-voice-notes' and name = v_note\.object_path/);
  assert.match(migration, /hashtextextended\(v_pair\.member_low::text \|\| ':' \|\| v_pair\.member_high::text, 481516\)/);
  assert.match(migration, /p_permission = 'none'[\s\S]*v_old = 'video' and p_permission in \('audio', 'video'\)/);
  assert.match(migration, /as \$\$ select \* from private\.joyheart_get_prompt_round_state\(\$1\); \$\$/);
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
  assert.match(lounge, /Quick Spark/);
  assert.match(lounge, /Deep Dive/);
  assert.match(lounge, /joyheart_begin_prompt_round/);
  assert.match(lounge, /from\("opening_prompts"\)/);
  assert.match(lounge, /p_prompt_id: chosenPrompt.id/);
  assert.match(lounge, /prompt\?\.question/);
  assert.match(lounge, /filter: "round_id=eq." \+ round\.id/);
  assert.match(lounge, /joyheart_submit_prompt_response/);
  assert.match(lounge, /joyheart_get_prompt_round_state/);
  assert.match(lounge, /partner_response/);
  assert.match(lounge, /Waiting for the other person to submit/);
  assert.match(lounge, /Private voice notes/);
  assert.match(lounge, /uploadVoiceNote/);
  assert.match(voicePlayback, /joyheart_authorize_voice_note/);
  assert.match(lounge, /conversation-media\/voice-notes/);
  assert.match(lounge, /deleteVoiceNote/);
  assert.match(lounge, /preload="none"/);
  assert.match(lounge, /Calls require mutual permission/);
  assert.match(lounge, /joyheart_set_call_permission/);
  assert.match(lounge, /conversation_call_permissions/);
  assert.match(lounge, /Withdraw/);
  assert.match(lounge, /Allow audio/);
  assert.match(lounge, /Allow video/);
  assert.match(lounge, /Calls are still not enabled/);
  assert.match(page, /@\/app\/components\/messaging\/ConversationClient/);
  assert.match(client, /import CommunicationLounge from "@\/components\/messaging\/CommunicationLounge"/);
  assert.match(client, /<OpeningActs /);
  assert.match(client, /<CommunicationLounge conversationId=\{conversationId\} closed=\{conversationClosed\}/);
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
