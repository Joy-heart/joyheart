import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { answerLimit, canOfferReveal, displayAnswer, followUpSuggestions, openingEventIsSafe, partnerAnswerVisible, staffPromptAccess } from "../app/lib/messaging/opening-acts.ts";

const migration = readFileSync(new URL("../supabase/migrations/20261218180000_joyheart_guided_opening_acts.sql", import.meta.url), "utf8");
const opening = readFileSync(new URL("../app/components/messaging/OpeningActs.tsx", import.meta.url), "utf8");
const client = readFileSync(new URL("../app/components/messaging/ConversationClient.tsx", import.meta.url), "utf8");
const desk = readFileSync(new URL("../app/lib/messaging/conversation-desk.ts", import.meta.url), "utf8");
const css = readFileSync(new URL("../app/globals.css", import.meta.url), "utf8");
const staffPage = readFileSync(new URL("../app/staff/openings/page.tsx", import.meta.url), "utf8");
const menu = readFileSync(new URL("../app/components/messaging/ConversationMenu.tsx", import.meta.url), "utf8");

test("private answers stay hidden until a confirmed reveal", () => {
  assert.equal(answerLimit("quick_spark"), 600);
  assert.equal(answerLimit("deep_dive"), 2000);
  const hidden = { status: "answering" as const, revealed_at: null, my_answer: "mine", partner_answer: "secret" };
  assert.equal(partnerAnswerVisible(null), false);
  assert.equal(partnerAnswerVisible(""), false);
  assert.equal(displayAnswer(hidden, "partner"), null);
  assert.equal(displayAnswer(hidden, "mine"), "mine");
  assert.equal(displayAnswer({ ...hidden, status: "skipped" }, "mine"), null);
  assert.equal(displayAnswer({ ...hidden, status: "exited" }, "partner"), null);
  assert.equal(canOfferReveal({ status: "answering", mine_submitted: true, partner_submitted: false, revealed_at: null }), false);
  assert.equal(canOfferReveal({ status: "choosing", mine_submitted: true, partner_submitted: true, revealed_at: null }), false);
  assert.equal(canOfferReveal({ status: "answering", mine_submitted: true, partner_submitted: true, revealed_at: null }), true);
  assert.equal(canOfferReveal({ status: "answering", mine_submitted: true, partner_submitted: true, revealed_at: "2026-12-18T00:00:00.000Z" }), false);
  const prompts = [
    { id: "1", mode: "quick_spark" as const, category: "values", question: "Which quality do you admire?" },
    { id: "2", mode: "quick_spark" as const, category: "values", question: "How does that quality show up?" },
    { id: "3", mode: "deep_dive" as const, category: "values", question: "What does a fair disagreement feel like?" },
  ];
  assert.deepEqual(followUpSuggestions(prompts, { id: "1", mode: "quick_spark", category: "values", follow_up: "Would you enjoy sharing it?" }), ["Would you enjoy sharing it?", "How does that quality show up?"]);
  assert.equal(openingEventIsSafe({ mine_submitted: true, partner_submitted: true, status: "answering" }), true);
  assert.equal(openingEventIsSafe({ partner_answer: "secret" }), false);
  assert.equal(openingEventIsSafe({ answer_body: "secret" }), false);
  assert.equal(openingEventIsSafe({ body: "secret" }), false);
  assert.equal(staffPromptAccess("moderator"), "read");
  assert.equal(staffPromptAccess("admin"), "edit");
  assert.equal(staffPromptAccess("super_admin"), "manage");
  assert.equal(staffPromptAccess("member"), "none");
});

test("opening acts do not replace messages, icebreakers, discovery, or realtime privacy", () => {
  assert.doesNotMatch(migration, /update public\.messages/i);
  assert.doesNotMatch(migration, /insert into public\.messages/i);
  assert.doesNotMatch(migration, /joyheart_feature_flags|member_discovery/);
  assert.doesNotMatch(migration, /supabase_realtime|alter publication/i);
  assert.match(migration, /joyheart_member_in_active_conversation/);
  assert.match(migration, /match_openings_one_open_session/);
  assert.match(migration, /unique \(opening_id, user_id\)/);
  assert.ok((migration.match(/joyheart\.opening_write', 'on', true/g) ?? []).length >= 4);
  assert.match(migration, /joyheart_lock_match_for_opening/);
  assert.match(migration, /hashtextextended\(v_low::text \|\| ':' \|\| v_high::text, 481516\)/);
  assert.match(migration, /private\.joyheart_block_member is missing the pair advisory lock/);
  const reconcile = readFileSync(new URL("../supabase/migrations/20261218170000_joyheart_pair_lock_reconcile.sql", import.meta.url), "utf8");
  const block = readFileSync(new URL("../supabase/migrations/20261217201000_joyheart_secure_message_edit.sql", import.meta.url), "utf8");
  assert.match(block, /hashtextextended\(v_low::text \|\| ':' \|\| v_high::text, 481516\)/);
  assert.match(reconcile, /hashtextextended\(v_low::text \|\| ':' \|\| v_high::text, 481516\)/);
  assert.doesNotMatch(reconcile, /create trigger|joyheart_unmatch_member|member_discovery|supabase_realtime/i);
  const original = readFileSync(new URL("../supabase/migrations/20261109100000_joyheart_matching_and_messaging.sql", import.meta.url), "utf8");
  const originalBlock = original.slice(original.indexOf("function private.joyheart_block_member"), original.indexOf("function private.joyheart_report_member"));
  assert.doesNotMatch(originalBlock, /pg_advisory|481516/);
  for (const name of ["joyheart_choose_opening_prompt", "joyheart_save_opening_answer", "joyheart_reveal_opening", "joyheart_close_opening"]) {
    const start = migration.indexOf(`function private.${name}`);
    const end = migration.indexOf("create or replace function", start + 10);
    const body = migration.slice(start, end);
    const pairLock = body.indexOf("joyheart_lock_match_for_opening");
    const openingLock = body.indexOf("match_openings where id = p_opening_id for update");
    assert.ok(pairLock > 0 && openingLock > pairLock, name);
  }
  const begin = migration.slice(migration.indexOf("function private.joyheart_begin_opening"), migration.indexOf("function private.joyheart_choose_opening_prompt"));
  assert.ok(begin.indexOf("joyheart_lock_match_for_opening") < begin.indexOf("status = 'skipped'"));
  assert.match(opening, /partner_answer: row\.revealed_at \? row\.partner_answer : null/);
  assert.match(opening, /session\.status === "revealed"/);
  assert.match(opening, /Unrevealed answers stay private/);
  assert.match(migration, /Only a super admin can change whether a prompt is active/);
  assert.match(desk, /export const ICEBREAKERS/);
  assert.match(menu, /ICEBREAKERS/);
  assert.match(opening, /joyheart_opening_state/);
  assert.match(opening, /window\.confirm/);
  assert.match(opening, /onDraft\(text\)/);
  assert.doesNotMatch(opening, /joyheart_send_message|\.channel\(/);
  assert.match(opening, /Opening Acts is not available in this conversation yet/);
  assert.match(client, /CommunicationLounge/);
  assert.match(client, /setBody\(text\)/);
  assert.doesNotMatch(client, /joyheart_opening_state/);
  assert.match(css, /\.opening-acts button,\.opening-acts textarea,\.opening-acts select\{min-height:44px\}/);
  assert.match(css, /@media \(max-width:800px\)/);
  assert.match(css, /html\[data-theme="dark"\] \.opening-acts/);
  assert.match(css, /prefers-color-scheme: dark/);
  assert.match(css, /prefers-reduced-motion: reduce/);
  assert.match(staffPage, /joyheart_current_staff_role/);
  assert.match(staffPage, /Opening prompts are not available yet|unavailable/);
  assert.doesNotMatch(staffPage, /joyheart_feature_flags|member_discovery/);
});
