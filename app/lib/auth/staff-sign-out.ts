export const STAFF_REVOCATION_FAILURE = "We could not revoke your other sessions. You are still signed in on this device. Please try again.";
export const MEMBER_SIGNOUT_FAILURE = "We could not sign you out. Please try again.";
export const STAFF_ROLE_CHECK_FAILURE = "We could not confirm whether other sessions were revoked. Please try again.";

const STAFF_ROLES = new Set(["moderator", "admin", "super_admin"]);

export function signOutScopeForRole(role: string | null) {
  return role !== null && STAFF_ROLES.has(role) ? "global" : "local";
}

type SignOutClient = {
  rpc: (name: "joyheart_current_staff_role") => Promise<{ data: unknown; error: unknown }>;
  auth: {
    signOut: (options: { scope: "local" | "global" }) => Promise<{ error: unknown }>;
  };
};

export async function signOutCurrentAccount(client: SignOutClient, mode: "staff" | "account") {
  if (mode === "staff") {
    try {
      const { error } = await client.auth.signOut({ scope: "global" });
      if (error) return { ok: false as const, scope: "global" as const, message: STAFF_REVOCATION_FAILURE };
    } catch {
      return { ok: false as const, scope: "global" as const, message: STAFF_REVOCATION_FAILURE };
    }
    return { ok: true as const, scope: "global" as const };
  }

  let role: unknown;
  try {
    const result = await client.rpc("joyheart_current_staff_role");
    if (result.error) return { ok: false as const, scope: null, message: STAFF_ROLE_CHECK_FAILURE };
    role = result.data;
  } catch {
    return { ok: false as const, scope: null, message: STAFF_ROLE_CHECK_FAILURE };
  }

  const scope = signOutScopeForRole(typeof role === "string" ? role : null);
  try {
    const { error } = await client.auth.signOut({ scope });
    if (error) {
      return {
        ok: false as const,
        scope,
        message: scope === "global" ? STAFF_REVOCATION_FAILURE : MEMBER_SIGNOUT_FAILURE,
      };
    }
  } catch {
    return {
      ok: false as const,
      scope,
      message: scope === "global" ? STAFF_REVOCATION_FAILURE : MEMBER_SIGNOUT_FAILURE,
    };
  }
  return { ok: true as const, scope };
}
