import { areCommunicationCallsAvailable } from "@/app/lib/messaging/communication-call-availability";

export const dynamic = "force-dynamic";

/**
 * Public, read-only readiness diagnostic. It exposes only configuration key
 * names, never credential values. Do not gate a top-level GET navigation on
 * Origin or Fetch Metadata: those headers vary across mobile browsers and
 * CORS does not apply to address-bar navigation.
 */
export async function GET() {
  const required = [
    "JOYHEART_CALLS_ENABLED",
    "CLOUDFLARE_REALTIME_APP_ID",
    "CLOUDFLARE_REALTIME_APP_TOKEN",
    "TURN_TOKEN_ID",
    "TURN_TOKEN",
  ] as const;
  const missing = required.filter((key) => {
    const value = process.env[key];
    return !value || (key === "JOYHEART_CALLS_ENABLED" && value !== "true");
  });
  const ready = areCommunicationCallsAvailable();
  return Response.json({
    ready,
    missing,
    provider: "cloudflare-realtime",
  }, {
    status: ready ? 200 : 503,
    headers: { "Cache-Control": "private, no-store" },
  });
}
