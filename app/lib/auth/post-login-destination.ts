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

function isMemberAccountPath(path: string, origin: string) {
  const target = new URL(path, origin);
  return target.pathname === "/account" || target.pathname === "/account/";
}

export function postLoginDestination(next: string | null, staffRole: string | null, origin: string): string {
  const explicit = safeSameOriginPath(next, origin);
  const leadership = Boolean(staffRole && LEADERSHIP_ROLES.has(staffRole));
  if (leadership) {
    if (explicit && !isMemberAccountPath(explicit, origin)) return explicit;
    return "/staff/dashboard";
  }
  return explicit ?? "/account";
}
