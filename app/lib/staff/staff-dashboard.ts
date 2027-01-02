import type { LeadershipRole } from "@/app/lib/staff/staff-access";

export type StaffConsoleLink = {
  href: string;
  label: string;
  current: boolean;
};

export type StaffMetric = {
  id: "photos" | "publication" | "staff" | "status";
  title: string;
  value: string;
  detail: string;
  href: string | null;
};

export type StaffActivityItem = {
  id: string;
  text: string;
  when: string;
};

export type StaffActivityView =
  | { state: "hidden" }
  | { state: "unavailable" }
  | { state: "empty" }
  | { state: "ready"; items: StaffActivityItem[] };

export type StaffAuditRow = {
  id: number | string;
  actor_email: string | null;
  target_email: string | null;
  action: string;
  previous_role: string | null;
  new_role: string | null;
  created_at: string;
};

const ROLE_LABELS: Record<string, string> = {
  super_admin: "Super Admin",
  admin: "Admin",
  moderator: "Moderator",
};

export function staffConsoleNavigation(role: LeadershipRole, currentHref = "/staff/dashboard"): StaffConsoleLink[] {
  const links: StaffConsoleLink[] = [
    { href: "/staff/dashboard", label: "Dashboard", current: false },
    { href: "/staff/photos", label: "Photo review", current: false },
    { href: "/staff/profiles", label: "Profile publication", current: false },
    { href: "/staff/reports", label: "Member reports", current: false },
    { href: "/staff/openings", label: "Opening prompts", current: false },
    { href: "/staff/billing", label: "Membership oversight", current: false },
  ];
  if (role === "super_admin") {
    links.push({ href: "/staff/roles", label: "Staff roles", current: false });
  }
  return links.map((item) => ({ ...item, current: item.href === currentHref }));
}

export function staffReportNavigation(role: "moderator" | LeadershipRole): StaffConsoleLink[] {
  if (role === "moderator") {
    return [
      { href: "/staff/photos", label: "Photo review", current: false },
      { href: "/staff/reports", label: "Member reports", current: true },
      { href: "/staff/openings", label: "Opening prompts", current: false },
    ];
  }
  return staffConsoleNavigation(role, "/staff/reports");
}

export function staffPromptNavigation(role: "moderator" | LeadershipRole): StaffConsoleLink[] {
  if (role === "moderator") {
    return [
      { href: "/staff/photos", label: "Photo review", current: false },
      { href: "/staff/reports", label: "Member reports", current: false },
      { href: "/staff/openings", label: "Opening prompts", current: true },
    ];
  }
  return staffConsoleNavigation(role, "/staff/openings");
}

export function staffDashboardMetrics(input: {
  role: LeadershipRole;
  pendingPhotos: { available: boolean; count: number | null };
  pendingPublication: { available: boolean; count: number | null };
  staffDirectory: { available: boolean; active: number; inactive: number } | null;
}): StaffMetric[] {
  const metrics: StaffMetric[] = [photoMetric(input.pendingPhotos), publicationMetric(input.pendingPublication)];
  if (input.role === "super_admin") metrics.push(staffMetric(input.staffDirectory));
  metrics.push(statusMetric(input));
  return metrics;
}

export function staffActivityView(
  role: LeadershipRole,
  audit: { available: boolean; entries: StaffAuditRow[] } | null,
): StaffActivityView {
  if (role !== "super_admin" || audit === null) return { state: "hidden" };
  if (!audit.available) return { state: "unavailable" };
  const items = audit.entries.slice(0, 5).map((entry) => ({
    id: String(entry.id),
    text: describeStaffAudit(entry),
    when: formatStaffTimestamp(entry.created_at),
  }));
  if (items.length === 0) return { state: "empty" };
  return { state: "ready", items };
}

export function describeStaffAudit(entry: StaffAuditRow) {
  const actor = present(entry.actor_email) ?? "Super Admin";
  const target = present(entry.target_email);
  const who = target ?? "a staff account";
  const nextRole = roleName(entry.new_role);
  switch (entry.action) {
    case "assign":
    case "appoint":
      return nextRole ? `${actor} appointed ${who} as ${nextRole}.` : `${actor} appointed ${who}.`;
    case "change":
      return nextRole ? `${actor} changed ${who}'s role to ${nextRole}.` : `${actor} changed ${who}'s role.`;
    case "deactivate":
      return `${actor} deactivated staff access for ${who}.`;
    case "reactivate":
      return `${actor} reactivated staff access for ${who}.`;
    case "remove":
      return `${actor} removed the staff assignment for ${who}.`;
    default:
      return target ? `${actor} recorded a staff change for ${target}.` : `${actor} recorded a staff change.`;
  }
}

export function formatStaffTimestamp(value: string) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "Unknown time";
  return `${new Intl.DateTimeFormat("en-GB", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: "UTC",
  }).format(date)} UTC`;
}

function present(value: string | null) {
  const trimmed = value?.trim();
  return trimmed ? trimmed : null;
}

function roleName(role: string | null) {
  if (!role) return null;
  return ROLE_LABELS[role] ?? null;
}

function photoMetric(pending: { available: boolean; count: number | null }): StaffMetric {
  if (!pending.available || pending.count === null) {
    return {
      id: "photos",
      title: "Pending photo reviews",
      value: "—",
      detail: "The photo queue could not be loaded.",
      href: "/staff/photos",
    };
  }
  const count = pending.count;
  return {
    id: "photos",
    title: "Pending photo reviews",
    value: String(count),
    detail: count === 0
      ? "No photos are waiting for review."
      : count === 1
        ? "One photo is waiting for review."
        : `${count} photos are waiting for review.`,
    href: "/staff/photos",
  };
}

function staffMetric(directory: { available: boolean; active: number; inactive: number } | null): StaffMetric {
  if (!directory?.available) {
    return {
      id: "staff",
      title: "Staff management",
      value: "—",
      detail: "The staff directory could not be loaded.",
      href: "/staff/roles",
    };
  }
  const inactive = directory.inactive === 1 ? "1 inactive assignment." : `${directory.inactive} inactive assignments.`;
  return {
    id: "staff",
    title: "Staff management",
    value: String(directory.active),
    detail: `${directory.active === 1 ? "1 active staff assignment." : `${directory.active} active staff assignments.`} ${inactive}`,
    href: "/staff/roles",
  };
}

function publicationMetric(pending: { available: boolean; count: number | null }): StaffMetric {
  if (!pending.available || pending.count === null) {
    return {
      id: "publication",
      title: "Profiles awaiting publication",
      value: "—",
      detail: "The publication queue could not be loaded. Nothing was published.",
      href: "/staff/profiles",
    };
  }
  const count = pending.count;
  return {
    id: "publication",
    title: "Profiles awaiting publication",
    value: String(count),
    detail: count === 0
      ? "No other profiles are waiting for publication."
      : count === 1
        ? "One profile is waiting for an Admin or Super Admin."
        : `${count} profiles are waiting for an Admin or Super Admin.`,
    href: "/staff/profiles",
  };
}

function statusMetric(input: {
  role: LeadershipRole;
  pendingPhotos: { available: boolean };
  pendingPublication: { available: boolean };
  staffDirectory: { available: boolean } | null;
}): StaffMetric {
  const checks = [
    `Photo review queue: ${input.pendingPhotos.available ? "available" : "unavailable"}.`,
    `Profile publication queue: ${input.pendingPublication.available ? "available" : "unavailable"}.`,
  ];
  if (input.role === "super_admin") {
    checks.push(`Staff directory: ${input.staffDirectory?.available ? "available" : "unavailable"}.`);
  }
  const ready = checks.every((line) => line.includes(": available."));
  return {
    id: "status",
    title: "System status",
    value: ready ? "Checked" : "Limited",
    detail: `${checks.join(" ")} This only reports data this page could read.`,
    href: null,
  };
}
