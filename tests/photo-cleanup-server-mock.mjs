export const cleanupAuth = {
  user: null,
  authError: null,
  isSuperAdmin: false,
  roleError: null,
  rpcNames: [],
};

export async function createSupabaseServerClient() {
  return {
    auth: {
      async getUser() {
        return { data: { user: cleanupAuth.user }, error: cleanupAuth.authError };
      },
    },
    async rpc(name) {
      cleanupAuth.rpcNames.push(name);
      return { data: cleanupAuth.isSuperAdmin, error: cleanupAuth.roleError };
    },
  };
}
