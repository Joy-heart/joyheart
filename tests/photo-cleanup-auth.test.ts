import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { beforeEach, test } from "node:test";
import { POST } from "../app/api/staff/photos/cleanup/route.ts";
import { cleanupAdmin } from "./photo-cleanup-admin-mock.mjs";
import { cleanupAuth } from "./photo-cleanup-server-mock.mjs";

const verifiedUser = { id: "11111111-1111-4111-8111-111111111111", email_confirmed_at: "2026-12-17T00:00:00.000Z" };
const folder = "11111111-1111-4111-8111-111111111111";
const old = new Date(Date.now() - 48 * 60 * 60 * 1000).toISOString();

beforeEach(() => {
  cleanupAuth.user = null;
  cleanupAuth.authError = null;
  cleanupAuth.isSuperAdmin = false;
  cleanupAuth.roleError = null;
  cleanupAuth.rpcNames = [];
  cleanupAdmin.calls = 0;
  cleanupAdmin.removed = [];
  cleanupAdmin.folders = [];
  cleanupAdmin.objects = [];
  cleanupAdmin.rows = [];
});

function request(body: unknown = {}) {
  return {
    headers: new Headers({ origin: "https://joyheart.app", "sec-fetch-site": "same-origin" }),
    nextUrl: { origin: "https://joyheart.app" },
    json: async () => body,
  };
}

test("anonymous and unverified callers cannot run photo cleanup", async () => {
  const anonymous = await POST(request({ role: "super_admin" }) as never);
  assert.equal(anonymous.status, 401);
  assert.deepEqual(await anonymous.json(), { error: "Sign in with a verified staff account." });
  assert.deepEqual(cleanupAuth.rpcNames, []);
  assert.equal(cleanupAdmin.calls, 0);

  cleanupAuth.user = { id: verifiedUser.id };
  cleanupAuth.isSuperAdmin = true;
  const unverified = await POST(request() as never);
  assert.equal(unverified.status, 401);
  assert.deepEqual(cleanupAuth.rpcNames, []);
  assert.equal(cleanupAdmin.calls, 0);
});

test("members, moderators, and admins receive 403 even if the browser claims Super Admin", async () => {
  cleanupAuth.user = verifiedUser;
  for (const level of ["member", "moderator", "admin"]) {
    cleanupAuth.rpcNames = [];
    cleanupAdmin.calls = 0;
    const response = await POST(request({ role: "super_admin", email: `${level}@example.com`, userId: verifiedUser.id }) as never);
    assert.equal(response.status, 403, level);
    assert.deepEqual(await response.json(), { error: "Super Admin access is required." });
    assert.deepEqual(cleanupAuth.rpcNames, ["joyheart_is_active_super_admin"]);
    assert.equal(cleanupAdmin.calls, 0, level);
  }
});

test("a Super Admin role check that fails does not open the private bucket", async () => {
  cleanupAuth.user = verifiedUser;
  cleanupAuth.isSuperAdmin = true;
  cleanupAuth.roleError = new Error("network down");
  const response = await POST(request() as never);
  assert.equal(response.status, 403);
  assert.equal(cleanupAdmin.calls, 0);
});

test("only a verified active Super Admin can clean up, and protected photos stay", async () => {
  cleanupAuth.user = verifiedUser;
  cleanupAuth.isSuperAdmin = true;
  cleanupAdmin.folders = [{ name: folder, id: null }];
  cleanupAdmin.objects = [
    { id: "pending", name: "pending.webp", created_at: old },
    { id: "approved", name: "approved.webp", created_at: old },
    { id: "rejected", name: "rejected.webp", created_at: old },
    { id: "removed", name: "removed.webp", created_at: old },
    { id: "orphan", name: "orphan.webp", created_at: old },
  ];
  cleanupAdmin.rows = [
    { storage_path: `${folder}/pending.webp`, moderation_status: "pending" },
    { storage_path: `${folder}/approved.webp`, moderation_status: "approved" },
    { storage_path: `${folder}/rejected.webp`, moderation_status: "rejected" },
    { storage_path: `${folder}/removed.webp`, moderation_status: "removed" },
  ];

  const response = await POST(request({ role: "member" }) as never);
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { success: true, scanned: 5, removed: 2 });
  assert.deepEqual(cleanupAuth.rpcNames, ["joyheart_is_active_super_admin"]);
  assert.equal(cleanupAdmin.calls, 1);
  assert.deepEqual(cleanupAdmin.removed, [`${folder}/removed.webp`, `${folder}/orphan.webp`]);
});

test("photo cleanup no longer authorizes through the general staff check", () => {
  const source = readFileSync(new URL("../app/api/staff/photos/cleanup/route.ts", import.meta.url), "utf8");
  assert.match(source, /joyheart_is_active_super_admin/);
  assert.match(source, /isSuperAdmin !== true/);
  assert.doesNotMatch(source, /joyheart_is_active_staff/);
  const review = readFileSync(new URL("../app/api/staff/photos/review/route.ts", import.meta.url), "utf8");
  assert.match(review, /joyheart_is_active_staff/);
});
