export const voiceAuth = { user: null, authError: null, rpcError: null, rpcData: null, rpcCalls: [] };
export async function createSupabaseServerClient() {
  return {
    auth: { async getUser() { return { data: { user: voiceAuth.user }, error: voiceAuth.authError }; } },
    async rpc(name, args) { voiceAuth.rpcCalls.push({ name, args }); return { data: voiceAuth.rpcData, error: voiceAuth.rpcError }; },
  };
}
