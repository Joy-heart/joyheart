import assert from "node:assert/strict";
import { test } from "node:test";
import { dashboardAccess, staffDashboardTools } from "../app/lib/staff/staff-access.ts";

test("verified admins and super admins can open the dashboard", () => {
  assert.equal(dashboardAccess({ signedIn: true, emailVerified: true, role: "admin" }), "dashboard");
  assert.equal(dashboardAccess({ signedIn: true, emailVerified: true, role: "super_admin" }), "dashboard");
});

test("moderators, members, inactive, removed, and banned accounts cannot open the dashboard", () => {
  for (const role of ["moderator", null, "owner", ""]) {
    assert.equal(dashboardAccess({ signedIn: true, emailVerified: true, role }), "account");
  }
});

test("signed-out and unverified visitors are sent to login instead of the dashboard", () => {
  assert.equal(dashboardAccess({ signedIn: false, emailVerified: false, role: null }), "login");
  assert.equal(dashboardAccess({ signedIn: true, emailVerified: false, role: "super_admin" }), "login");
});

test("admins receive read-only membership oversight while only super admins receive staff-role management", () => {
  const admin = staffDashboardTools("admin").map((tool) => tool.href);
  const superAdmin = staffDashboardTools("super_admin").map((tool) => tool.href);
  assert.deepEqual(admin, ["/staff/photos", "/staff/profiles", "/staff/reports", "/staff/openings", "/staff/billing"]);
  assert.deepEqual(superAdmin, ["/staff/photos", "/staff/profiles", "/staff/reports", "/staff/openings", "/staff/billing", "/staff/roles"]);
  assert.equal(admin.includes("/staff/roles"), false);\n  assert.equal(admin.includes("/staff/billing"), true);
});
