import assert from "node:assert/strict";
import { test } from "node:test";
import { postLoginDestination } from "../app/lib/auth/post-login-destination.ts";

const origin = "https://joyheart.app";

test("super admin login goes to the staff dashboard", () => {
  assert.equal(postLoginDestination(null, "super_admin", origin), "/staff/dashboard");
  assert.equal(postLoginDestination("/account", "super_admin", origin), "/staff/dashboard");
  assert.equal(postLoginDestination("/account?welcome=1", "super_admin", origin), "/staff/dashboard");
});

test("admin login goes to the staff dashboard", () => {
  assert.equal(postLoginDestination(null, "admin", origin), "/staff/dashboard");
  assert.equal(postLoginDestination("/account", "admin", origin), "/staff/dashboard");
  assert.equal(postLoginDestination("", "admin", origin), "/staff/dashboard");
});

test("moderator login goes to the member account", () => {
  assert.equal(postLoginDestination(null, "moderator", origin), "/account");
  assert.equal(postLoginDestination("/account", "moderator", origin), "/account");
});

test("ordinary member login goes to the member account", () => {
  assert.equal(postLoginDestination(null, null, origin), "/account");
  assert.equal(postLoginDestination("/account", null, origin), "/account");
  assert.equal(postLoginDestination(null, "owner", origin), "/account");
});

test("ordinary members keep a safe same-site destination and reject unsafe redirects", () => {
  assert.equal(postLoginDestination("/discover?welcome=1", null, origin), "/discover?welcome=1");
  assert.equal(postLoginDestination("/messages/abc#latest", "moderator", origin), "/messages/abc#latest");
  assert.equal(postLoginDestination("https://evil.example/steal", null, origin), "/account");
  assert.equal(postLoginDestination("//evil.example/phish", "moderator", origin), "/account");
  assert.equal(postLoginDestination("/\\evil.example", null, origin), "/account");
});

test("leadership rejects external redirects and can still open another safe staff path", () => {
  assert.equal(postLoginDestination("https://evil.example/steal", "admin", origin), "/staff/dashboard");
  assert.equal(postLoginDestination("//evil.example", "super_admin", origin), "/staff/dashboard");
  assert.equal(postLoginDestination("/\\evil.example", "admin", origin), "/staff/dashboard");
  assert.equal(postLoginDestination("/staff/photos", "admin", origin), "/staff/photos");
  assert.equal(postLoginDestination("/staff/roles", "super_admin", origin), "/staff/roles");
});
