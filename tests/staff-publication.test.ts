import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const migration = readFileSync(new URL("../supabase/migrations/20261218001000_joyheart_staff_profile_publication.sql", import.meta.url), "utf8");
const route = readFileSync(new URL("../app/api/staff/profiles/publish/route.ts", import.meta.url), "utf8");
const page = readFileSync(new URL("../app/staff/profiles/page.tsx", import.meta.url), "utf8");

test("publication is limited to active admins and records the reviewer", () => {
  assert.match(migration, /assignment\.role in \('admin', 'super_admin'\)/);
  assert.doesNotMatch(migration, /assignment\.role in \('moderator'/);
  assert.match(migration, /p_profile_id = v_reviewer/);
  assert.match(migration, /v_status is distinct from 'pending_review'/);
  assert.match(migration, /moderation_status = 'approved'/);
  assert.match(migration, /communication', 'weekend', 'conflict', 'values', 'affection', 'pace'/);
  assert.match(migration, /email_confirmed_at is not null/);
  assert.match(migration, /deleted_at is null/);
  assert.match(migration, /insert into public\.profile_publication_reviews/);
  assert.match(migration, /set publication_status = 'published'/);
  assert.doesNotMatch(migration, /member_discovery|joyheart_discover_candidates|joyheart_is_match_eligible/);
  assert.match(migration, /revoke all on table public\.profile_publication_reviews from public, anon, authenticated/);
  assert.match(migration, /revoke all on function private\.joyheart_can_publish_profiles\(\) from public, anon, authenticated/);
});

test("the publication route checks the server role and cannot publish the caller", () => {
  assert.match(route, /joyheart_current_staff_role/);
  assert.match(route, /role !== "admin" && role !== "super_admin"/);
  assert.match(route, /joyheart_publish_member_profile/);
  assert.match(route, /profileId === user\.id/);
  assert.doesNotMatch(route, /joyheart_is_active_staff/);
  assert.doesNotMatch(route, /body\.role|decision/);
  assert.match(page, /role !== "admin" && role !== "super_admin"/);
  assert.match(page, /joyheart_list_profiles_pending_publication/);
});
