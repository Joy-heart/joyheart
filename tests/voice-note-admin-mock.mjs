export const voiceAdminState = { calls: 0, rpcError: null, rpcData: null, downloadError: null, downloadData: null, uploadError: null, uploadCalls: [], removed: [], removeError: null };
export function createSupabaseAdminClient() {
  voiceAdminState.calls++;
  return {
    async rpc(name, args) { voiceAdminState.rpcCalls?.push({ name, args }); return { data: voiceAdminState.rpcData, error: voiceAdminState.rpcError }; },
    storage: { from() { return {
      async download(path) { voiceAdminState.downloadPath = path; return { data: voiceAdminState.downloadData, error: voiceAdminState.downloadError }; },
      async upload(path, body, options) { voiceAdminState.uploadCalls.push({ path, body, options }); return { data: null, error: voiceAdminState.uploadError }; },
      async remove(paths) { voiceAdminState.removed.push(...paths); return { data: [], error: voiceAdminState.removeError }; },
    }; } },
  };
}
