import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const page = readFileSync(new URL("../app/staff/photos/page.tsx", import.meta.url), "utf8");
const queue = readFileSync(new URL("../app/components/staff/PhotoModerationQueue.tsx", import.meta.url), "utf8");

test("staff photo preview URLs expire after 10 minutes and the queue can be refreshed", () => {
  assert.match(page, /createSignedUrl\(photo\.storage_path,\s*600\)/);
  assert.doesNotMatch(page, /createSignedUrl\(photo\.storage_path,\s*30\)/);
  assert.match(queue, /Refresh queue/);
  assert.match(queue, /window\.location\.reload/);
});

test("staff photos page stays private and excludes the reviewer's own photos", () => {
  assert.match(page, /joyheart_is_active_staff/);
  assert.match(page, /\.neq\("user_id", user\.id\)/);
  assert.match(page, /moderation_status", "pending"/);
});
