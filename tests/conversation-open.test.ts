import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { MESSAGE_FIELDS, loadMemberConversation, type ConversationReader } from "../app/lib/messaging/message-history.ts";

const page = readFileSync(new URL("../app/messages/[conversationId]/page.tsx", import.meta.url), "utf8");
const client = readFileSync(new URL("../app/components/messaging/ConversationClient.tsx", import.meta.url), "utf8");
const fields = readFileSync(new URL("../app/lib/messaging/message-history.ts", import.meta.url), "utf8");

const LOW = "00000000-0000-4000-8000-000000000001";
const HIGH = "00000000-0000-4000-8000-000000000002";
const CONVERSATION = "00000000-0000-4000-8000-000000000010";
const MATCH = "00000000-0000-4000-8000-000000000020";
const OUTSIDER = "00000000-0000-4000-8000-000000000099";

function reader(userId: string | null, options: { messages?: unknown[] | null; messageError?: boolean; throwOnSelect?: boolean } = {}): ConversationReader & { selected: string[] } {
  const selected: string[] = [];
  function query(table: string) {
    let userFilter = "";
    const builder = {
      select(fields: string) {
        selected.push(fields);
        if (options.throwOnSelect || typeof fields !== "string") throw new TypeError("columns.split is not a function");
        return builder;
      },
      eq(column: string, value: string) {
        if (column === "user_id") userFilter = value;
        return builder;
      },
      order() { return builder; },
      limit() { return builder; },
      async maybeSingle() {
        if (table === "conversations") return { data: { id: CONVERSATION, match_id: MATCH }, error: null };
        if (table === "profile_matches") return { data: { member_low: LOW, member_high: HIGH, status: "active" }, error: null };
        if (table === "profiles") {
          const names: Record<string, string> = { [LOW]: "Lina", [HIGH]: "Amina" };
          return { data: { display_name: names[userFilter] ?? "" }, error: null };
        }
        return { data: null, error: null };
      },
      then(resolve: (value: { data: unknown[] | null; error: { message: string } | null }) => unknown, reject?: (reason: unknown) => unknown) {
        const result = table === "messages"
          ? { data: options.messageError ? null : options.messages ?? [], error: options.messageError ? { message: "permission denied" } : null }
          : { data: [], error: null };
        return Promise.resolve(result).then(resolve, reject);
      },
    };
    return builder;
  }
  return {
    selected,
    auth: { getUser: async () => ({ data: { user: userId ? { id: userId } : null } }) },
    from: query,
  };
}

test("the server page does not import a runtime value from the client conversation module", () => {
  assert.equal(typeof MESSAGE_FIELDS, "string");
  assert.match(MESSAGE_FIELDS, /^id,sender_id,body,created_at,delivered_at,read_at,reply_to_message_id,edited_at,deleted_at$/);
  assert.doesNotMatch(fields, /^["']use client["']/m);
  assert.doesNotMatch(page, /MESSAGE_FIELDS/);
  assert.match(page, /import ConversationClient from "@\/app\/components\/messaging\/ConversationClient"/);
  assert.match(page, /loadMemberConversation/);
  assert.match(client, /Say hello/);
  assert.match(client, /from "@\/app\/lib\/messaging\/message-history"/);
});

test("an empty conversation opens for either participant and says nothing was thrown", async () => {
  for (const userId of [LOW, HIGH]) {
    const supabase = reader(userId, { messages: [] });
    const loaded = await loadMemberConversation(supabase, CONVERSATION);
    assert.equal(loaded.status, "ready");
    if (loaded.status !== "ready") continue;
    assert.deepEqual(loaded.messages, []);
    assert.equal(loaded.hasMore, false);
    assert.equal(loaded.displayName, userId === LOW ? "Amina" : "Lina");
    assert.equal(loaded.currentDisplayName, userId === LOW ? "Lina" : "Amina");
    assert.equal(loaded.otherMemberId, userId === LOW ? HIGH : LOW);
    assert.equal(supabase.selected.includes(MESSAGE_FIELDS), true);
  }
});

test("an unrelated member cannot open the conversation", async () => {
  const loaded = await loadMemberConversation(reader(OUTSIDER), CONVERSATION);
  assert.equal(loaded.status, "not-found");
});

test("a missing session and a message query failure do not throw", async () => {
  assert.equal((await loadMemberConversation(reader(null), CONVERSATION)).status, "unauthenticated");
  assert.equal((await loadMemberConversation(reader(LOW, { messageError: true }), CONVERSATION)).status, "unavailable");
  assert.equal((await loadMemberConversation(reader(LOW, { throwOnSelect: true }), CONVERSATION)).status, "unavailable");
});
