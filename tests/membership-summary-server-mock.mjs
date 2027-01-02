export const membershipAuth = { user: null, error: null, throws: false, calls: 0 };
export async function createSupabaseServerClient() {
  membershipAuth.calls++;
  if (membershipAuth.throws) throw new Error("auth unavailable");
  return { auth: { async getUser() { return { data: { user: membershipAuth.user }, error: membershipAuth.error }; } } };
}
