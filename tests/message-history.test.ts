import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import {
  chronological,
  mergeMessages,
  olderMessageFilter,
  preservedScrollTop,
} from "../app/lib/messaging/message-history.ts";

const loader = readFileSync(new URL("../app/lib/messaging/message-history.ts", import.meta.url), "utf8");
const client = readFileSync(new URL("../app/components/messaging/ConversationClient.tsx", import.meta.url), "utf8");
const migration = readFileSync(new URL("../supabase/migrations/20261217190000_joyheart_message_revisions_and_report_review.sql", import.meta.url), "utf8");
const editGuard = readFileSync(new URL("../supabase/migrations/20261217201000_joyheart_secure_message_edit.sql", import.meta.url), "utf8");

test("the newest page is shown in chronological order", () => {
  const newestFirst = [
    { id: "m-3", created_at: "2026-12-17T12:00:03.000Z", body: "third" },
    { id: "m-2", created_at: "2026-12-17T12:00:02.000Z", body: "second" },
    { id: "m-1", created_at: "2026-12-17T12:00:02.000Z", body: "same second, earlier id" },
  ];
  assert.deepEqual(chronological(newestFirst).map((message) => message.id), ["m-1", "m-2", "m-3"]);
  assert.match(loader, /ascending:\s*false/);
  assert.match(loader, /\.limit\(100\)/);
});

test("older pages and realtime events do not create duplicate messages", () => {
  const current = [
    { id: "m-2", created_at: "2026-12-17T12:00:02.000Z", body: "current" },
    { id: "m-3", created_at: "2026-12-17T12:00:03.000Z", body: "latest" },
  ];
  const older = [
    { id: "m-1", created_at: "2026-12-17T12:00:01.000Z", body: "earlier" },
    { id: "m-2", created_at: "2026-12-17T12:00:02.000Z", body: "updated" },
  ];
  const merged = mergeMessages(current, older);
  assert.deepEqual(merged.map((message) => message.id), ["m-1", "m-2", "m-3"]);
  assert.equal(merged[1].body, "updated");
  assert.equal(olderMessageFilter(merged[0]), 'created_at.lt."2026-12-17T12:00:01.000Z",and(created_at.eq."2026-12-17T12:00:01.000Z",id.lt.m-1)');
});

test("loading earlier messages keeps the same viewport", () => {
  assert.equal(preservedScrollTop(800, 20, 1100), 320);
  assert.equal(preservedScrollTop(800, 0, 800), 0);
  assert.match(client, /Load earlier messages/);
  assert.match(client, /preservedScrollTop/);
});

test("edit revisions stay private and force RLS is not enabled", () => {
  assert.match(migration, /private\.joyheart_message_revisions/);
  assert.match(migration, /JOYHEART_MESSAGE_REVISION_IMMUTABLE/);
  assert.match(migration, /revoke all on table private\.joyheart_message_revisions from public, anon, authenticated/);
  assert.doesNotMatch(migration, /force row level security/i);
  assert.match(editGuard, /profile_blocks/);
  assert.match(editGuard, /pg_advisory_xact_lock/);
  assert.match(editGuard, /revoke all on function private\.joyheart_edit_message\(uuid, text\) from public, anon, authenticated/);
  assert.doesNotMatch(editGuard, /force row level security/i);
  assert.match(client, /joyheart_edit_message/);
  assert.match(client, /joyheart_delete_message/);
});
