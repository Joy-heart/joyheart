export const sessionProbe = {
  mode: "unsigned",
  refreshed: [],
};

export function createServerClient(_url, _key, options) {
  return {
    auth: {
      async getClaims() {
        if (sessionProbe.refreshed.length > 0) options.cookies.setAll(sessionProbe.refreshed);
        if (sessionProbe.mode === "throw") throw new Error("network down");
        if (sessionProbe.mode === "error") return { data: { claims: { sub: "stale" } }, error: new Error("invalid jwt") };
        if (sessionProbe.mode === "signed-in") return { data: { claims: { sub: "member-without-staff-role" } }, error: null };
        return { data: { claims: null }, error: null };
      },
    },
  };
}
