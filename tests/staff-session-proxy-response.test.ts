import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { NextRequest } from "next/server";
import { proxy } from "../proxy.ts";
import { sessionProbe } from "./staff-session-supabase-mock.mjs";

const refreshedCookies = [
  { name: "sb-access-token", value: "refreshed-access", options: { httpOnly: true, secure: true, sameSite: "lax" as const, path: "/", maxAge: 3600 } },
  { name: "sb-refresh-token", value: "refreshed-refresh", options: { httpOnly: true, secure: true, sameSite: "lax" as const, path: "/", maxAge: 3600 } },
];

beforeEach(() => {
  process.env.NEXT_PUBLIC_SUPABASE_URL = "https://quiyoobztyzebocqttoa.supabase.co";
  process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY = "sb_publishable_test";
  sessionProbe.mode = "unsigned";
  sessionProbe.refreshed = [];
});

function request(path: string) {
  return new NextRequest(`https://joyheart.app${path}`);
}

function assertPrivate(response: Response) {
  assert.equal(response.headers.get("cache-control"), "private, no-store, max-age=0");
  assert.equal(response.headers.get("pragma"), "no-cache");
  assert.equal(response.headers.get("expires"), "0");
}

function assertLoginRedirect(response: Response, next: string) {
  assert.equal(response.status, 307);
  const location = new URL(response.headers.get("location") ?? "");
  assert.equal(location.origin, "https://joyheart.app");
  assert.equal(location.pathname, "/login");
  assert.equal(location.searchParams.get("next"), next);
  assertPrivate(response);
}

function assertContinues(response: Response) {
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("location"), null);
  assert.equal(response.headers.get("x-middleware-next"), "1");
  assertPrivate(response);
}

function assertRefreshedCookies(response: Response) {
  const cookies = response.headers.getSetCookie();
  for (const cookie of refreshedCookies) {
    const header = cookies.find((item) => item.startsWith(`${cookie.name}=`));
    assert.ok(header, cookies.join(" | "));
    assert.match(header, new RegExp(`^${cookie.name}=${cookie.value}(?:;|$)`));
    assert.match(header, /HttpOnly/);
    assert.match(header, /Secure/);
    assert.match(header, /SameSite=lax/);
    assert.match(header, /Path=\//);
    assert.match(header, /Max-Age=3600/);
  }
}

test("an unsigned staff page redirects to the same-site login and keeps the original path", async () => {
  const response = await proxy(request("/staff/dashboard?tab=queue"));
  assertLoginRedirect(response, "/staff/dashboard?tab=queue");
});

test("an unsigned staff API returns JSON 401 and does not redirect", async () => {
  const response = await proxy(request("/api/staff/photos/review"));
  assert.equal(response.status, 401);
  assert.equal(response.headers.get("location"), null);
  assert.match(response.headers.get("content-type") ?? "", /^application\/json\b/);
  assert.deepEqual(await response.json(), { error: "Sign in is required." });
  assertPrivate(response);
});

test("refreshed Supabase cookies and their attributes survive the staff redirect and 401", async () => {
  sessionProbe.refreshed = refreshedCookies;
  const redirect = await proxy(request("/staff/dashboard?tab=queue"));
  assertLoginRedirect(redirect, "/staff/dashboard?tab=queue");
  assertRefreshedCookies(redirect);

  const denied = await proxy(request("/api/staff/photos/review"));
  assert.equal(denied.status, 401);
  assert.equal(denied.headers.get("location"), null);
  assertRefreshedCookies(denied);
  assertPrivate(denied);
});

test("cookies refreshed before a claims or network failure still survive the denial", async () => {
  sessionProbe.mode = "error";
  sessionProbe.refreshed = refreshedCookies;
  const claimsFailure = await proxy(request("/staff/dashboard"));
  assertLoginRedirect(claimsFailure, "/staff/dashboard");
  assertRefreshedCookies(claimsFailure);

  sessionProbe.mode = "throw";
  const networkFailure = await proxy(request("/api/staff/photos/review"));
  assert.equal(networkFailure.status, 401);
  assert.equal(networkFailure.headers.get("location"), null);
  assert.deepEqual(await networkFailure.json(), { error: "Sign in is required." });
  assertRefreshedCookies(networkFailure);
});

test("a signed-in member still reaches staff and member handlers", async () => {
  sessionProbe.mode = "signed-in";
  sessionProbe.refreshed = refreshedCookies;
  for (const path of ["/staff/dashboard", "/api/staff/photos/review", "/account", "/discover", "/matches", "/messages/abc"]) {
    const response = await proxy(request(path));
    assertContinues(response);
    assertRefreshedCookies(response);
  }
});

test("unsigned member routes still redirect without changing their destination", async () => {
  assertLoginRedirect(await proxy(request("/account")), "/account");
  assertLoginRedirect(await proxy(request("/discover?page=2")), "/discover?page=2");
  assertLoginRedirect(await proxy(request("/matches")), "/matches");
  assertLoginRedirect(await proxy(request("/messages/abc")), "/messages/abc");
});
