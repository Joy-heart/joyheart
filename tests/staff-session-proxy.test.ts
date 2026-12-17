import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { matchPattern } from "../node_modules/vinext/dist/server/middleware-matcher.js";
import { proxySessionDecision, sessionIsVerified } from "../app/lib/auth/session-gate.ts";

const proxySource = readFileSync(new URL("../proxy.ts", import.meta.url), "utf8");
const matcher = [...proxySource.matchAll(/"(\/[^"]+)"/g)].map((match) => match[1]);

test("the proxy matcher covers staff pages and staff APIs", () => {
  for (const path of ["/staff", "/staff/", "/staff/dashboard", "/staff/photos", "/api/staff", "/api/staff/photos/review"]) {
    assert.equal(matcher.some((pattern) => matchPattern(path, pattern)), true, path);
  }
});

test("staff pages without a session redirect to login", () => {
  assert.equal(proxySessionDecision("/staff", false), "login");
  assert.equal(proxySessionDecision("/staff/", false), "login");
  assert.equal(proxySessionDecision("/staff/dashboard", false), "login");
  assert.equal(proxySessionDecision("/staff/photos", false), "login");
  assert.equal(proxySessionDecision("/staff/roles", false), "login");
});

test("staff APIs without a session return 401 instead of a login redirect", () => {
  assert.equal(proxySessionDecision("/api/staff", false), "unauthorized");
  assert.equal(proxySessionDecision("/api/staff/photos/review", false), "unauthorized");
  assert.equal(proxySessionDecision("/api/staff/photos/cleanup", false), "unauthorized");
});

test("a verified session reaches staff handlers with no role check", () => {
  assert.equal(sessionIsVerified({ sub: "member-without-staff-role" }, false), true);
  for (const path of ["/staff", "/staff/dashboard", "/staff/photos", "/api/staff/photos/review"]) {
    assert.equal(proxySessionDecision(path, true), "next");
  }
  assert.equal(proxySessionDecision.length, 2);
});

test("account and discover still redirect only when the session is missing", () => {
  assert.equal(proxySessionDecision("/account", false), "login");
  assert.equal(proxySessionDecision("/account/settings", false), "login");
  assert.equal(proxySessionDecision("/discover", false), "login");
  assert.equal(proxySessionDecision("/discover/people", false), "login");
  assert.equal(proxySessionDecision("/matches", false), "login");
  assert.equal(proxySessionDecision("/messages/abc", false), "login");
  assert.equal(proxySessionDecision("/account", true), "next");
  assert.equal(proxySessionDecision("/discover", true), "next");
});

test("claims and network failures are not treated as a signed-in session", () => {
  assert.equal(sessionIsVerified(null, false), false);
  assert.equal(sessionIsVerified({ sub: "" }, false), false);
  assert.equal(sessionIsVerified({ sub: "member" }, true), false);
  assert.equal(sessionIsVerified(undefined, true), false);
  assert.equal(proxySessionDecision("/staff/dashboard", sessionIsVerified({ sub: "member" }, true)), "login");
  assert.equal(proxySessionDecision("/api/staff/photos/review", sessionIsVerified(null, true)), "unauthorized");
  assert.equal(proxySessionDecision("/account", sessionIsVerified({ sub: "member" }, true)), "login");
});

test("public routes and lookalike paths stay outside the staff gate", () => {
  assert.equal(proxySessionDecision("/login", false), "next");
  assert.equal(proxySessionDecision("/auth/callback", false), "next");
  assert.equal(proxySessionDecision("/staffing", false), "next");
  assert.equal(proxySessionDecision("/api/staffing", false), "next");
});

test("the proxy enforces the session gate and does not authorize staff roles", () => {
  assert.match(proxySource, /proxySessionDecision\(request\.nextUrl\.pathname, sessionIsVerified\(claims, verificationFailed\)\)/);
  assert.match(proxySource, /verificationFailed = true/);
  assert.match(proxySource, /NextResponse\.json\(\{ error: "Sign in is required\." \}, \{ status: 401 \}\)/);
  assert.match(proxySource, /destination\.searchParams\.set\("next", request\.nextUrl\.pathname \+ request\.nextUrl\.search\)/);
  assert.match(proxySource, /supabase\.auth\.getClaims\(\)/);
  assert.doesNotMatch(proxySource, /joyheart_is_active_staff|joyheart_is_active_super_admin|joyheart_current_staff_role|staff_roles|super_admin|moderator/);
});
