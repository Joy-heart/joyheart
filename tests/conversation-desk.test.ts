import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import {
  ICEBREAKERS,
  MENU_SECTIONS,
  applyPrefsPatch,
  conversationIsUnread,
  conversationPrefsFromQuery,
  defaultConversationPrefs,
  extractSharedLinks,
  filterConversations,
  prefsToRow,
  replyExcerpt,
  sanitizeListLabel,
  sanitizeTheme,
  saveConversationPrefs,
  searchMessages,
  visibleMessages,
  type DeskConversation,
} from "../app/lib/messaging/conversation-desk.ts";

const migration = readFileSync(new URL("../supabase/migrations/20261218140000_joyheart_conversation_member_prefs.sql", import.meta.url), "utf8");
const menu = readFileSync(new URL("../app/components/messaging/ConversationMenu.tsx", import.meta.url), "utf8");
const client = readFileSync(new URL("../app/components/messaging/ConversationClient.tsx", import.meta.url), "utf8");
const css = readFileSync(new URL("../app/globals.css", import.meta.url), "utf8");

const LOW = "11111111-1111-4111-8111-111111111111";
const HIGH = "22222222-2222-4222-8222-222222222222";

function item(id: string, name: string, prefs = defaultConversationPrefs(), unreadCount = 0): DeskConversation {
  return {
    conversationId: id,
    matchId: id,
    otherMemberId: id === "a" ? HIGH : LOW,
    displayName: name,
    place: name === "Amina" ? "Nairobi" : "London",
    matchedAt: id === "a" ? "2026-12-01T00:00:00.000Z" : "2026-11-01T00:00:00.000Z",
    unreadCount,
    prefs,
  };
}

test("each member keeps a separate view of pin, archive, unread and hidden history", () => {
  const messages = [
    { id: "m1", created_at: "2026-01-01T00:00:00.000Z", body: "hello", read_at: "2026-01-02T00:00:00.000Z" },
    { id: "m2", created_at: "2026-12-18T00:00:00.000Z", body: "still here" },
  ];
  const amina = applyPrefsPatch(defaultConversationPrefs(), { hiddenBefore: "2026-06-01T00:00:00.000Z", markedUnreadAt: "2026-12-18T00:00:00.000Z", pinnedAt: "2026-12-18T00:00:00.000Z" });
  const lina = defaultConversationPrefs();
  assert.deepEqual(visibleMessages(messages, amina.hiddenBefore).map((message) => message.id), ["m2"]);
  assert.deepEqual(visibleMessages(messages, lina.hiddenBefore).map((message) => message.id), ["m1", "m2"]);
  assert.equal(messages[0].read_at, "2026-01-02T00:00:00.000Z");
  assert.equal(conversationIsUnread({ unreadCount: 0, prefs: amina }), true);
  assert.equal(conversationIsUnread({ unreadCount: 0, prefs: lina }), false);

  const rows = [
    item("a", "Amina", amina),
    item("b", "Lina", applyPrefsPatch(lina, { archivedAt: "2026-12-01T00:00:00.000Z" })),
  ];
  assert.deepEqual(filterConversations(rows, "", "all").map((row) => row.displayName), ["Amina"]);
  assert.deepEqual(filterConversations(rows, "london", "archived").map((row) => row.displayName), ["Lina"]);
  assert.deepEqual(filterConversations(rows, "", "pinned").map((row) => row.displayName), ["Amina"]);
});

test("preferences stay personal and do not rewrite messages", async () => {
  assert.equal(sanitizeListLabel("  This   spring "), "This spring");
  assert.equal(sanitizeListLabel("all"), null);
  assert.equal(sanitizeListLabel("x".repeat(50))?.length, 40);
  assert.equal(sanitizeTheme("whatsapp"), "ivory");
  assert.equal(sanitizeTheme("dusk"), "dusk");
  const row = prefsToRow(LOW, "conversation", applyPrefsPatch(defaultConversationPrefs(), { theme: "evening", notifications: "muted" }));
  assert.equal(row.user_id, LOW);
  assert.equal(row.theme, "evening");
  assert.equal("body" in row, false);
  assert.equal(conversationPrefsFromQuery({ data: null, error: { message: "missing relation" } }).available, false);
  assert.equal(conversationPrefsFromQuery({ data: { theme: "nope", milestone_visible: true }, error: null }).prefs.theme, "ivory");

  let saved: Record<string, unknown> | null = null;
  const result = await saveConversationPrefs({
    from(table) {
      assert.equal(table, "conversation_member_prefs");
      return { upsert: async (value) => { saved = value; return { error: null }; } };
    },
  }, LOW, "conversation", defaultConversationPrefs());
  assert.equal(result.ok, true);
  assert.equal(saved?.user_id, LOW);
  assert.doesNotMatch(migration, /delete from public\.messages/i);
  assert.doesNotMatch(migration, /update public\.messages/i);
  assert.match(migration, /enable row level security/);
  assert.match(migration, /force row level security/);
  assert.match(migration, /user_id = \(select auth\.uid\(\)\)/);
  assert.match(migration, /m\.status = 'active'/);
  assert.match(migration, /revoke all on public\.conversation_member_prefs from public, anon, authenticated/);
  assert.doesNotMatch(migration, /end-to-end encryption/i);
});

test("search, links and the menu stay inside the loaded conversation", () => {
  const messages = [
    { id: "1", body: "See https://example.com/plans).", created_at: "2026-12-18T10:00:00.000Z", deleted_at: null },
    { id: "2", body: "https://secret.example/hidden", created_at: "2026-12-17T10:00:00.000Z", deleted_at: "2026-12-17T11:00:00.000Z" },
  ];
  assert.deepEqual(extractSharedLinks(messages), ["https://example.com/plans"]);
  assert.equal(searchMessages(messages, "plans", "").length, 1);
  assert.equal(searchMessages(messages, "", "2026-12-17").length, 0);
  assert.equal(replyExcerpt("a ".repeat(100)).length <= 140, true);
  assert.equal(MENU_SECTIONS.length, 8);
  assert.equal(ICEBREAKERS.length >= 3, true);
  assert.match(menu, /MENU_SECTIONS/);
  assert.match(menu, /does not offer end-to-end encryption/);
  assert.match(menu, /does not delete the messages/);
  assert.doesNotMatch(menu, /joyheart_send_message/);
  assert.match(client, /onInsert=\{\(text\) => \{ setEditing\(null\); setReplyTo\(null\); setBody\(text\); \}\}/);
  assert.match(client, /visibleMessages/);
  assert.match(client, /joyheart_send_message/);
  assert.match(client, /joyheart_block_member/);
  assert.match(css, /@media \(max-width:800px\)/);
  assert.match(css, /min-height:44px/);
  assert.match(css, /\.chat-layout\.with-menu\{grid-template-columns:minmax\(0,1fr\) minmax\(240px,320px\)/);
});
