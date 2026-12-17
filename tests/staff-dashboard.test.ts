import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import {
  describeStaffAudit,
  staffActivityView,
  staffConsoleNavigation,
  staffDashboardMetrics,
} from "../app/lib/staff/staff-dashboard.ts";
import { resolveJoyheartTheme } from "../app/lib/staff/staff-theme.ts";

const page = readFileSync(new URL("../app/staff/dashboard/page.tsx", import.meta.url), "utf8");
const view = readFileSync(new URL("../app/components/staff/StaffDashboard.tsx", import.meta.url), "utf8");
const css = readFileSync(new URL("../app/globals.css", import.meta.url), "utf8");

test("admin navigation and metrics omit staff management", () => {
  assert.deepEqual(staffConsoleNavigation("admin").map((item) => item.href), ["/staff/dashboard", "/staff/photos"]);
  const metrics = staffDashboardMetrics({
    role: "admin",
    pendingPhotos: { available: true, count: 0 },
    staffDirectory: null,
  });
  assert.deepEqual(metrics.map((metric) => metric.id), ["photos", "status"]);
  assert.equal(metrics[0].value, "0");
  assert.equal(staffActivityView("admin", { available: true, entries: [] }).state, "hidden");
});

test("super admin metrics use real counts and do not invent a queue", () => {
  const metrics = staffDashboardMetrics({
    role: "super_admin",
    pendingPhotos: { available: true, count: 2 },
    staffDirectory: { available: true, active: 3, inactive: 1 },
  });
  assert.deepEqual(metrics.map((metric) => metric.id), ["photos", "staff", "status"]);
  assert.equal(metrics[0].value, "2");
  assert.equal(metrics[1].value, "3");
  assert.equal(metrics[2].value, "Checked");
  assert.match(staffConsoleNavigation("super_admin").map((item) => item.href).join(","), /\/staff\/roles/);
});

test("unavailable sources stay blank instead of showing zero", () => {
  const metrics = staffDashboardMetrics({
    role: "super_admin",
    pendingPhotos: { available: false, count: null },
    staffDirectory: { available: false, active: 0, inactive: 0 },
  });
  assert.equal(metrics[0].value, "—");
  assert.equal(metrics[1].value, "—");
  assert.equal(metrics[2].value, "Limited");
  assert.match(metrics[2].detail, /Photo review queue: unavailable/);
  assert.match(metrics[2].detail, /Staff directory: unavailable/);
});

test("staff activity is limited to recorded audit rows", () => {
  assert.equal(staffActivityView("super_admin", { available: true, entries: [] }).state, "empty");
  assert.equal(staffActivityView("super_admin", { available: false, entries: [] }).state, "unavailable");
  const ready = staffActivityView("super_admin", {
    available: true,
    entries: [{
      id: 7,
      actor_email: "lead@example.com",
      target_email: "mod@example.com",
      action: "appoint",
      previous_role: null,
      new_role: "moderator",
      created_at: "2026-12-17T12:00:00.000Z",
    }],
  });
  assert.equal(ready.state, "ready");
  if (ready.state === "ready") {
    assert.equal(ready.items[0].text, "lead@example.com appointed mod@example.com as Moderator.");
    assert.match(ready.items[0].when, /UTC/);
  }
  assert.match(describeStaffAudit({
    id: 1,
    actor_email: null,
    target_email: null,
    action: "remove",
    previous_role: "admin",
    new_role: null,
    created_at: "not-a-date",
  }), /removed an account from staff/);
});

test("the private dashboard is not indexable and follows the site theme", () => {
  assert.match(page, /index: false/);
  assert.match(page, /follow: false/);
  assert.equal(resolveJoyheartTheme(null, true), "light");
  assert.equal(resolveJoyheartTheme("light", true), "light");
  assert.equal(resolveJoyheartTheme("dark", false), "dark");
  assert.equal(resolveJoyheartTheme("system", true), "dark");
  assert.equal(resolveJoyheartTheme("system", false), "light");
  const staffCss = css.slice(css.indexOf("body:has(.staff-console)"), css.indexOf("/* Member matching"));
  assert.match(staffCss, /html\[data-theme="dark"\] \.staff-console/);
  assert.doesNotMatch(staffCss, /prefers-color-scheme/);
  assert.match(view, /StaffTheme/);
});

test("the dashboard still authorizes on the server and only a super admin reads staff records", () => {
  assert.match(page, /joyheart_current_staff_role/);
  assert.match(page, /dashboardAccess\(/);
  assert.match(page, /moderation_status", "pending"/);
  assert.doesNotMatch(page, /createSupabaseAdmin|service_role|member_reports/);
  const restricted = page.slice(page.indexOf('leadership === "super_admin"'));
  assert.match(restricted, /joyheart_list_staff_roles/);
  assert.match(restricted, /joyheart_list_staff_role_audit/);
  assert.doesNotMatch(page.slice(0, page.indexOf('leadership === "super_admin"')), /joyheart_list_staff_roles/);
  assert.match(view, /activity.state === "hidden"/);
  assert.doesNotMatch(view, /coming soon|revenue|active users|member management/i);
});
