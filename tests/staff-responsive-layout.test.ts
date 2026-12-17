import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const css = readFileSync(new URL("../app/globals.css", import.meta.url), "utf8");
const roles = readFileSync(new URL("../app/components/staff/StaffRoleManager.tsx", import.meta.url), "utf8");
const consentCss = readFileSync(new URL("../app/components/public/resources.css", import.meta.url), "utf8");
const dashboard = readFileSync(new URL("../app/staff/dashboard/page.tsx", import.meta.url), "utf8");
const rolePage = readFileSync(new URL("../app/staff/roles/page.tsx", import.meta.url), "utf8");

test("staff assignments become labeled cards through 430px and stay a table above that", () => {
  assert.match(css, /@media \(max-width: 760px\)/);
  assert.match(css, /\.staff-admin-table thead \{ display: none; \}/);
  assert.match(css, /\.staff-admin-table td::before \{ content: attr\(data-label\)/);
  assert.match(roles, /data-label="Email"/);
  assert.match(roles, /data-label="Appointed"/);
  assert.match(roles, /data-label="Manage"/);
});

test("cookie settings stays in normal document flow instead of covering the page", () => {
  assert.match(consentCss, /\.jh-cookie-settings-link\{position:static;/);
  assert.doesNotMatch(consentCss, /\.jh-cookie-settings-link\{position:fixed/);
});

test("the dashboard links only to existing tools and keeps role management super-admin only", () => {
  assert.match(dashboard, /href="\/staff\/photos"/);
  assert.match(dashboard, /role === "super_admin" && <li><a href="\/staff\/roles">/);
  assert.match(dashboard, /role !== "admin" && role !== "super_admin"/);
  assert.doesNotMatch(dashboard, /coming soon|revenue|active users/i);
  assert.match(rolePage, /joyheart_is_active_super_admin/);
});
