const LEADERSHIP_ROLES = new Set(["admin", "super_admin"]);

export function safeSameOriginPath(value: string | null, origin: string): string | null {
  if (!value || !value.startsWith("/") || value.startsWith("//") || value.includes("\\") || value.includes("://")) return null;
  if (/[\u0000-\u001F\u007F]/.test(value)) return null;
  try {
    const target = new URL(value, origin);
    if (target.origin !== origin) return null;
    return `${target.pathname}${target.search}${target.hash}`;
  } catch {
    return null;
  }
}

function routePathname(path: string, origin: string) {
  const pathname = new URL(path, origin).pathname;
  return pathname.length > 1 && pathname.endsWith("/") ? pathname.slice(0, -1) : pathname;
}

function permittedStaffDestination(path: string, staffRole: string, origin: string) {
  const pathname = routePathname(path, origin);
  if (pathname === "/staff/photos" || pathname === "/staff/reports" || pathname === "/staff/profiles" || pathname === "/staff/openings") return path;
  if (pathname === "/staff/roles" && staffRole === "super_admin") return path;
  return null;
}

export function postLoginDestination(next: string | null, staffRole: string | null, origin: string): string {
  const explicit = safeSameOriginPath(next, origin);
  if (staffRole && LEADERSHIP_ROLES.has(staffRole)) {
    return (explicit && permittedStaffDestination(explicit, staffRole, origin)) || "/staff/dashboard";
  }
  return explicit ?? "/discover";
}
