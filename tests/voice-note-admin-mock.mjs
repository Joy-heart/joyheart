export const voiceAdminState = { calls: 0, rpcCalls: [], rpcResults: {}, rpcError: null, rpcData: null, downloadError: null, downloadData: null, uploadError: null, uploadCalls: [], removed: [], removeError: null };
export function createSupabaseAdminClient() {
  voiceAdminState.calls++;
  return {
    async rpc(name, args) {
      voiceAdminState.rpcCalls.push({ name, args });
      const configured = voiceAdminState.rpcResults[name];
      return configured ?? { data: voiceAdminState.rpcData, error: voiceAdminState.rpcError };
    },
    storage: { from() { return {
      async download(path) { voiceAdminState.downloadPath = path; return { data: voiceAdminState.downloadData, error: voiceAdminState.downloadError }; },
      async upload(path, body, options) { voiceAdminState.uploadCalls.push({ path, body, options }); return { data: null, error: voiceAdminState.uploadError }; },
      async remove(paths) { voiceAdminState.removed.push(...paths); return { data: [], error: voiceAdminState.removeError }; },
    }; } },
  };
}
