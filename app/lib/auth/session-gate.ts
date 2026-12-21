const MEMBER_ROUTES = ["/account", "/discover", "/matches", "/messages", "/notifications"];

export type ProxySessionDecision = "next" | "login" | "unauthorized";

function normalizedPath(pathname: string) {
  return pathname.length > 1 && pathname.endsWith("/") ? pathname.slice(0, -1) : pathname;
}

export function sessionIsVerified(claims: { sub?: string } | null | undefined, verificationFailed: boolean) {
  return !verificationFailed && typeof claims?.sub === "string" && claims.sub.length > 0;
}

// Session presence only. Staff role checks stay in the page, API route, and database.
export function proxySessionDecision(pathname: string, sessionVerified: boolean): ProxySessionDecision {
  const path = normalizedPath(pathname);
  const staffApi = path === "/api/staff" || path.startsWith("/api/staff/");
  const staffPage = path === "/staff" || path.startsWith("/staff/");
  const member = MEMBER_ROUTES.some((route) => path === route || path.startsWith(`${route}/`));
  if (!staffApi && !staffPage && !member) return "next";
  if (sessionVerified) return "next";
  return staffApi ? "unauthorized" : "login";
}
