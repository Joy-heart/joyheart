import assert from "node:assert/strict";
import test from "node:test";
import { getActiveMemberNavigationItem } from "../app/components/member/member-navigation.ts";

test("member navigation highlights the correct top-level page", () => {
  assert.equal(getActiveMemberNavigationItem("/discover", ""), "Discover");
  assert.equal(getActiveMemberNavigationItem("/explore", ""), "Explore");
  assert.equal(getActiveMemberNavigationItem("/account", ""), "Profile");
});

test("Likes and Chat never appear active at the same time", () => {
  assert.equal(getActiveMemberNavigationItem("/matches", "#likes-sent"), "Likes");
  assert.equal(getActiveMemberNavigationItem("/matches", ""), "Chat");
  assert.equal(getActiveMemberNavigationItem("/matches", "#other-section"), "Chat");
});

test("Chat remains active in an individual conversation", () => {
  assert.equal(getActiveMemberNavigationItem("/messages", ""), "Chat");
  assert.equal(getActiveMemberNavigationItem("/messages/conversation-123", ""), "Chat");
});

test("public and staff routes do not activate a member tab", () => {
  assert.equal(getActiveMemberNavigationItem("/", ""), null);
  assert.equal(getActiveMemberNavigationItem("/login", ""), null);
  assert.equal(getActiveMemberNavigationItem("/staff/dashboard", ""), null);
});
