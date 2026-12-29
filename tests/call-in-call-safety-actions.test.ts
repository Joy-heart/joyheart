import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const controls = readFileSync(new URL("../components/messaging/LiveCallControls.tsx", import.meta.url), "utf8");
const lounge = readFileSync(new URL("../components/messaging/CommunicationLounge.tsx", import.meta.url), "utf8");
const conversation = readFileSync(new URL("../app/components/messaging/ConversationClient.tsx", import.meta.url), "utf8");

test("in-call reporting uses the established private member-report RPC and call conversation context", () => {
  assert.match(controls, /joyheart_report_member/);
  assert.match(controls, /p_reported_id:otherMemberId/);
  assert.match(controls, /p_conversation_id:conversationId/);
  assert.match(controls, /p_message_id:null/);
  assert.match(controls, /Your private report has been sent to the JoyHeart safety team/);
});

test("in-call block ends or declines the server-authoritative call before invoking the established block RPC", () => {
  const transition = controls.indexOf('api("/api/calls/"+encodeURIComponent(call.id),"PATCH",{status:next})');
  const block = controls.indexOf('supabase.rpc("joyheart_block_member"');
  assert.notEqual(transition, -1);
  assert.notEqual(block, -1);
  assert.ok(transition < block, "call transition must complete before block mutation");
  assert.match(controls, /p_target_id:otherMemberId/);
});

test("call safety actions receive the other matched member ID through the existing conversation tree", () => {
  assert.match(conversation, /<CommunicationLounge[^>]*otherMemberId=\{otherMemberId\}/);
  assert.match(lounge, /<LiveCallControls[^>]*otherMemberId=\{otherMemberId\}/);
  assert.match(controls, /otherMemberId:string/);
});

test("report and block controls are available for ringing and active calls only", () => {
  assert.match(controls, /call\.status==="ringing"\|\|call\.status==="active"/);
  assert.match(controls, /onClick=\{\(\)=>void blockDuringCall\(\)\}/);
  assert.match(controls, /onClick=\{\(\)=>\{setReportOpen/);
});
