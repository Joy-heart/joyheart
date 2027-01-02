export const staffBillingAuth = { user: null, error: null, role: null, roleError: null, throws: false };
export async function createSupabaseServerClient() {
  if (staffBillingAuth.throws) throw new Error("auth unavailable");
  return {
    auth: { async getUser() { return { data: { user: staffBillingAuth.user }, error: staffBillingAuth.error }; } },
    async rpc(name) { if (name !== "joyheart_current_staff_role") throw new Error("unexpected rpc"); return { data: staffBillingAuth.role, error: staffBillingAuth.roleError }; },
  };
}
