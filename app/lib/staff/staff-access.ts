export type LeadershipRole = "admin" | "super_admin";

export function dashboardAccess(input: {
  signedIn: boolean;
  emailVerified: boolean;
  role: string | null;
}): "login" | "dashboard" | "account" {
  if (!input.signedIn || !input.emailVerified) return "login";
  if (input.role === "admin" || input.role === "super_admin") return "dashboard";
  return "account";
}

export function staffDashboardTools(role: LeadershipRole) {
  const tools = [
    { href: "/staff/photos", label: "Review pending photos" },
    { href: "/staff/profiles", label: "Publish profiles" },
    { href: "/staff/reports", label: "Review member reports" },
    { href: "/staff/openings", label: "Opening prompts" },
    { href: "/staff/billing", label: "Membership oversight" },
  ];
  if (role === "super_admin") tools.push({ href: "/staff/roles", label: "Manage staff roles" });
  return tools;
}

export function roleLabel(role: LeadershipRole) {
  return role === "super_admin" ? "Super Admin" : "Admin";
}
