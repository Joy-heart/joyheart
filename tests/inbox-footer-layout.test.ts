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
