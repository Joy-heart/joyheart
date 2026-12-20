export const voiceAdminState = { calls: 0, rpcError: null, rpcData: null, downloadError: null, downloadData: null, removed: [] };
export function createSupabaseAdminClient() {
  voiceAdminState.calls++;
  return {
    async rpc(name, args) { return { data: voiceAdminState.rpcData, error: voiceAdminState.rpcError }; },
    storage: { from() { return {
      async download() { return { data: voiceAdminState.downloadData, error: voiceAdminState.downloadError }; },
      async remove(paths) { voiceAdminState.removed.push(...paths); return { data: [], error: null }; },
    }; } },
  };
}
