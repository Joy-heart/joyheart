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

export function postLoginDestination(next: string | null, staffRole: string | null, origin: string): string {
  const explicit = safeSameOriginPath(next, origin);
  if (explicit) return explicit;
  return staffRole && LEADERSHIP_ROLES.has(staffRole) ? "/staff/dashboard" : "/account";
}
