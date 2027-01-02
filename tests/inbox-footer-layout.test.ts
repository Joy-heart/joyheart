import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const layout = readFileSync(new URL("../app/messages/layout.tsx", import.meta.url), "utf8");
const css = readFileSync(new URL("../app/globals.css", import.meta.url), "utf8");
const footer = readFileSync(new URL("../app/components/SiteFooter.tsx", import.meta.url), "utf8");

test("private messaging routes mark the inbox shell and hide only the global footer", () => {
  assert.match(layout, /className="inbox-route-shell"/);
  assert.match(css, /body:has\(\.inbox-route-shell\)\s*>\s*\.site-footer\s*\{\s*display:\s*none;/);
  assert.match(footer, /className="site-footer"/);
  assert.match(css, /\.site-footer\s*\{/);
});

test("mobile member screens do not show overlays over conversations or member content", () => {
  assert.match(css, /body:has\(\.chat-layout\)[\s\S]*?\.jh-cookie-settings-link\s*\{\s*display:\s*none\s*!important;/);
  assert.match(css, /body:has\(\.member-area\)[\s\S]*?\.pwa-install-banner\s*\{\s*display:\s*none\s*!important;/);
});

test("mobile chat fills the viewport above the fixed member navigation", () => {
  assert.match(css, /\.chat-layout\.member-panel\s*\{[^}]*height:\s*calc\(100dvh\s*-\s*80px\s*-\s*env\(safe-area-inset-bottom\)\)\s*!important/s);
  assert.match(css, /\.member-bottom-nav\s*\{[\s\S]*?min-height:\s*calc\(66px\s*\+\s*env\(safe-area-inset-bottom\)\)/s);
  assert.match(css, /\.chat-layout\.member-panel\s*>\s*\.chat-main-column\s*\{[^}]*min-height:\s*0\s*!important/s);
  assert.match(css, /\.chat-layout\.member-panel\s*>\s*\.chat-main-column\s*>\s*\.chat-messages\s*\{[^}]*flex:\s*1\s*1\s*0\s*!important/s);
  assert.match(css, /\.chat-layout\.member-panel\s*>\s*\.chat-main-column\s*>\s*\.chat-compose\s*\{[^}]*flex:\s*0\s*0\s*auto\s*!important/s);
});

test("mobile chat composer stays above the complete fixed navigation footprint", () => {
  assert.match(css, /\.chat-layout\.member-panel[\s\S]*?\.chat-compose\s*\{[^}]*z-index:\s*12\s*!important/s);
  assert.match(css, /\.chat-layout\.member-panel[\s\S]*?\.chat-messages\s*\{[^}]*overflow-y:\s*auto\s*!important/s);
});

test("mobile inbox keeps matches horizontally scrollable and conversation actions compact", () => {
  assert.match(css, /\.new-match-strip\s*\{[^}]*overflow-x:\s*auto\s*!important/s);
  assert.match(css, /\.inbox-page \.inbox-row-actions \.member-action\s*\{[^}]*min-height:\s*32px\s*!important/s);
  assert.match(css, /\.inbox-page \.inbox-last-message\s*\{[\s\S]*?text-overflow:\s*ellipsis/s);
});


test("inbox previews are single tap targets with latest message and unread context", () => {
  const desk = readFileSync(new URL("../app/components/messaging/ConversationDesk.tsx", import.meta.url), "utf8");
  assert.match(desk, /className="inbox-row-main" href=\{["']?\/?/);
  assert.match(desk, /className="inbox-preview-unread"/);
  assert.match(css, /\.inbox-row-main\s*\{/);
  assert.match(css, /\.inbox-row-main \.inbox-last-message\s*\{[^}]*text-overflow:\s*ellipsis/s);
  assert.match(css, /\.inbox-row-actions\s*\{\s*display:\s*none\s*!important;/);
});


test("live inbox previews reorder conversations when a new message arrives", () => {
  const desk = readFileSync(new URL("../app/components/messaging/ConversationDesk.tsx", import.meta.url), "utf8");
  assert.match(desk, /\.map\(\(item\) => item\.conversationId !== conversationId/);
  assert.match(desk, /\.sort\(\(a, b\) => Date\.parse\(b\.lastMessageAt\) - Date\.parse\(a\.lastMessageAt\)\)/);
});


test("live inbox refresh preserves pinned ordering and uses compact recent timestamps", () => {
  const desk = readFileSync(new URL("../app/components/messaging/ConversationDesk.tsx", import.meta.url), "utf8");
  assert.match(desk, /sortConversations\(current[\s\S]*?lastMessageAt/);
  assert.match(desk, /if \(dayDelta === 0\)/);
  assert.match(desk, /if \(dayDelta === 1\) return "Yesterday"/);
});
