import assert from "node:assert/strict";
import { test } from "node:test";
import { postLoginDestination } from "../app/lib/auth/post-login-destination.ts";

const origin = "https://joyheart.app";

test("admin and super admin with no next parameter land on the staff dashboard", () => {
  assert.equal(postLoginDestination(null, "admin", origin), "/staff/dashboard");
  assert.equal(postLoginDestination(null, "super_admin", origin), "/staff/dashboard");
  assert.equal(postLoginDestination("", "admin", origin), "/staff/dashboard");
});

test("admin and super admin member destinations still land on the staff dashboard", () => {
  for (const role of ["admin", "super_admin"]) {
    assert.equal(postLoginDestination("/account", role, origin), "/staff/dashboard");
    assert.equal(postLoginDestination("/discover", role, origin), "/staff/dashboard");
    assert.equal(postLoginDestination("/messages", role, origin), "/staff/dashboard");
  }
});

test("admin and super admin may open photo review, and only a super admin may open role management", () => {
  assert.equal(postLoginDestination("/staff/photos", "admin", origin), "/staff/photos");
  assert.equal(postLoginDestination("/staff/profiles", "admin", origin), "/staff/profiles");
  assert.equal(postLoginDestination("/staff/profiles", "super_admin", origin), "/staff/profiles");
  assert.equal(postLoginDestination("/staff/profiles", "moderator", origin), "/staff/profiles");
  assert.equal(postLoginDestination("/staff/photos", "super_admin", origin), "/staff/photos");
  assert.equal(postLoginDestination("/staff/reports", "admin", origin), "/staff/reports");
  assert.equal(postLoginDestination("/staff/reports", "super_admin", origin), "/staff/reports");
  assert.equal(postLoginDestination("/staff/openings", "admin", origin), "/staff/openings");
  assert.equal(postLoginDestination("/staff/openings", "super_admin", origin), "/staff/openings");
  assert.equal(postLoginDestination("/staff/openings", "moderator", origin), "/staff/openings");
  assert.equal(postLoginDestination("/staff/roles", "super_admin", origin), "/staff/roles");
  assert.equal(postLoginDestination("/staff/roles", "admin", origin), "/staff/dashboard");
});

test("external and protocol-relative redirects send leadership back to the dashboard", () => {
  assert.equal(postLoginDestination("https://evil.example/steal", "admin", origin), "/staff/dashboard");
  assert.equal(postLoginDestination("https://evil.example/steal", "super_admin", origin), "/staff/dashboard");
  assert.equal(postLoginDestination("//evil.example/phish", "admin", origin), "/staff/dashboard");
  assert.equal(postLoginDestination("//evil.example", "super_admin", origin), "/staff/dashboard");
  assert.equal(postLoginDestination("/\\evil.example", "admin", origin), "/staff/dashboard");
});

test("moderators and ordinary members keep safe destinations and default to the account page", () => {
  assert.equal(postLoginDestination(null, "moderator", origin), "/account");
  assert.equal(postLoginDestination("/account", "moderator", origin), "/account");
  assert.equal(postLoginDestination(null, null, origin), "/account");
  assert.equal(postLoginDestination("/account", null, origin), "/account");
  assert.equal(postLoginDestination(null, "owner", origin), "/account");
  assert.equal(postLoginDestination("/discover?welcome=1", null, origin), "/discover?welcome=1");
  assert.equal(postLoginDestination("/messages/abc#latest", "moderator", origin), "/messages/abc#latest");
  assert.equal(postLoginDestination("/staff/reports", "moderator", origin), "/staff/reports");
  assert.equal(postLoginDestination("/staff/roles", "moderator", origin), "/staff/roles");
  assert.equal(postLoginDestination("https://evil.example/steal", null, origin), "/account");
  assert.equal(postLoginDestination("//evil.example/phish", "moderator", origin), "/account");
  assert.equal(postLoginDestination("/\\evil.example", null, origin), "/account");
});
