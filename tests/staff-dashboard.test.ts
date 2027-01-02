import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import {
  describeStaffAudit,
  staffActivityView,
  staffConsoleNavigation,
  staffReportNavigation,
  staffDashboardMetrics,
} from "../app/lib/staff/staff-dashboard.ts";
import { resolveJoyheartTheme } from "../app/lib/staff/staff-theme.ts";

const page = readFileSync(new URL("../app/staff/dashboard/page.tsx", import.meta.url), "utf8");
const view = readFileSync(new URL("../app/components/staff/StaffDashboard.tsx", import.meta.url), "utf8");
const css = readFileSync(new URL("../app/globals.css", import.meta.url), "utf8");\nconst billingPage = readFileSync(new URL("../app/staff/billing/page.tsx", import.meta.url), "utf8");\nconst billingView = readFileSync(new URL("../app/components/staff/StaffBillingOversight.tsx", import.meta.url), "utf8");

test("admin navigation and metrics omit staff management", () => {
  assert.deepEqual(staffConsoleNavigation("admin").map((item) => item.href), ["/staff/dashboard", "/staff/photos", "/staff/profiles", "/staff/reports", "/staff/openings", "/staff/billing"]);
  const metrics = staffDashboardMetrics({
    role: "admin",
    pendingPhotos: { available: true, count: 0 },
    pendingPublication: { available: true, count: 0 },
    staffDirectory: null,
  });
  assert.deepEqual(metrics.map((metric) => metric.id), ["photos", "publication", "status"]);
  assert.equal(metrics[0].value, "0");
  assert.equal(staffActivityView("admin", { available: true, entries: [] }).state, "hidden");
});

test("super admin metrics use real counts and do not invent a queue", () => {
  const metrics = staffDashboardMetrics({
    role: "super_admin",
    pendingPhotos: { available: true, count: 2 },
    pendingPublication: { available: true, count: 1 },
    staffDirectory: { available: true, active: 3, inactive: 1 },
  });
  assert.deepEqual(metrics.map((metric) => metric.id), ["photos", "publication", "staff", "status"]);
  assert.equal(metrics[0].value, "2");
  assert.equal(metrics[1].value, "1");
  assert.equal(metrics[2].value, "3");
  assert.equal(metrics[3].value, "Checked");
  assert.match(staffConsoleNavigation("super_admin").map((item) => item.href).join(","), /\/staff\/roles/);
});

test("unavailable sources stay blank instead of showing zero", () => {
  const metrics = staffDashboardMetrics({
    role: "super_admin",
    pendingPhotos: { available: false, count: null },
    pendingPublication: { available: false, count: null },
    staffDirectory: { available: false, active: 0, inactive: 0 },
  });
  assert.equal(metrics[0].value, "—");
  assert.equal(metrics[1].value, "—");
  assert.equal(metrics[2].value, "—");
  assert.equal(metrics[3].value, "Limited");
  assert.match(metrics[3].detail, /Photo review queue: unavailable/);
  assert.match(metrics[3].detail, /Profile publication queue: unavailable/);
  assert.match(metrics[3].detail, /Staff directory: unavailable/);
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
      action: "assign",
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
  assert.equal(describeStaffAudit({
    id: 1,
    actor_email: null,
    target_email: null,
    action: "remove",
    previous_role: "admin",
    new_role: null,
    created_at: "not-a-date",
  }), "Super Admin removed the staff assignment for a staff account.");
});

test("staff audit descriptions use the recorded action, email, and role", () => {
  const row = (action: string, role: string | null = "admin", extra: Partial<{
    actor_email: string | null;
    target_email: string | null;
    previous_role: string | null;
    new_role: string | null;
  }> = {}) => ({
    id: action,
    actor_email: extra.actor_email === undefined ? null : extra.actor_email,
    target_email: extra.target_email === undefined ? "joyheartapp@gmail.com" : extra.target_email,
    action,
    previous_role: extra.previous_role === undefined ? "moderator" : extra.previous_role,
    new_role: extra.new_role === undefined ? role : extra.new_role,
    created_at: "2026-12-17T12:00:00.000Z",
  });

  assert.equal(describeStaffAudit(row("assign")), "Super Admin appointed joyheartapp@gmail.com as Admin.");
  assert.equal(describeStaffAudit(row("appoint", "moderator")), "Super Admin appointed joyheartapp@gmail.com as Moderator.");
  assert.equal(describeStaffAudit(row("change", "admin")), "Super Admin changed joyheartapp@gmail.com's role to Admin.");
  assert.equal(describeStaffAudit(row("deactivate", null, { new_role: null })), "Super Admin deactivated staff access for joyheartapp@gmail.com.");
  assert.equal(describeStaffAudit(row("reactivate", "super_admin")), "Super Admin reactivated staff access for joyheartapp@gmail.com.");
  assert.equal(describeStaffAudit(row("remove", null, { new_role: null })), "Super Admin removed the staff assignment for joyheartapp@gmail.com.");
  assert.equal(
    describeStaffAudit(row("assign", "admin", { actor_email: "lead@example.com" })),
    "lead@example.com appointed joyheartapp@gmail.com as Admin.",
  );
  assert.equal(describeStaffAudit(row("assign", null, { new_role: null })), "Super Admin appointed joyheartapp@gmail.com.");
  assert.equal(describeStaffAudit(row("change", null, { new_role: "owner" })), "Super Admin changed joyheartapp@gmail.com's role.");
  assert.equal(describeStaffAudit(row("mystery", null, { new_role: null })), "Super Admin recorded a staff change for joyheartapp@gmail.com.");
  assert.equal(
    describeStaffAudit(row("assign", "admin", { actor_email: "  ", target_email: "  " })),
    "Super Admin appointed a staff account as Admin.",
  );
  assert.doesNotMatch(describeStaffAudit(row("assign")), /recorded assign/);
});

test("report navigation follows the staff role", () => {
  assert.deepEqual(staffReportNavigation("moderator").map((item) => item.href), ["/staff/photos", "/staff/reports", "/staff/openings"]);
  assert.equal(staffReportNavigation("moderator").find((item) => item.href === "/staff/reports")?.current, true);
  assert.equal(staffReportNavigation("admin").some((item) => item.href === "/staff/roles"), false);
  assert.equal(staffReportNavigation("super_admin").some((item) => item.href === "/staff/roles"), true);
  assert.equal(staffConsoleNavigation("admin").find((item) => item.href === "/staff/dashboard")?.current, true);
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

test("membership oversight is leadership-only, read-only, and responsive", () => {
  assert.match(billingPage, /joyheart_current_staff_role/);
  assert.match(billingPage, /role !== "admin" && role !== "super_admin"/);
  assert.match(billingPage, /index: false/);
  assert.match(billingView, /fetch\("\/api\/staff\/billing\/oversight"/);
  assert.match(billingView, /cache: "no-store"/);
  assert.match(billingView, /Payments are not enabled/);
  assert.match(billingView, /Read only/);
  assert.match(billingView, /Refresh overview/);
  assert.doesNotMatch(billingView, /joyheart_manage_staff|payment_attempts|provider_customer_reference|member_id/);
  assert.match(css, /\.staff-billing-status-row/);
  assert.match(css, /@media\(max-width:600px\)[\s\S]*\.staff-billing-refresh/);
});
