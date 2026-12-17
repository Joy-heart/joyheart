import assert from "node:assert/strict";
import { test } from "node:test";
import { postLoginDestination } from "../app/lib/auth/post-login-destination.ts";

const origin = "https://joyheart.app";

test("super admin and admin without an explicit next land on the staff dashboard", () => {
  assert.equal(postLoginDestination(null, "super_admin", origin), "/staff/dashboard");
  assert.equal(postLoginDestination("", "admin", origin), "/staff/dashboard");
});

test("members, moderators, and unknown roles land on the member account", () => {
  assert.equal(postLoginDestination(null, null, origin), "/account");
  assert.equal(postLoginDestination(null, "moderator", origin), "/account");
  assert.equal(postLoginDestination(null, "owner", origin), "/account");
});

test("an explicit same-site next destination is preserved for every role", () => {
  assert.equal(postLoginDestination("/discover?welcome=1", "super_admin", origin), "/discover?welcome=1");
  assert.equal(postLoginDestination("/account", "admin", origin), "/account");
  assert.equal(postLoginDestination("/messages/abc#latest", null, origin), "/messages/abc#latest");
});

test("external and open-redirect next values are rejected", () => {
  assert.equal(postLoginDestination("https://evil.example/steal", "admin", origin), "/staff/dashboard");
  assert.equal(postLoginDestination("//evil.example", "super_admin", origin), "/staff/dashboard");
  assert.equal(postLoginDestination("/\\evil.example", "admin", origin), "/staff/dashboard");
  assert.equal(postLoginDestination("https://evil.example", null, origin), "/account");
  assert.equal(postLoginDestination("//evil.example/phish", "moderator", origin), "/account");
});
