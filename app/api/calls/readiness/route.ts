import { NextRequest } from "next/server";
import { areCommunicationCallsAvailable } from "@/app/lib/messaging/communication-call-availability";

export const dynamic = "force-dynamic";

/**
 * Readiness endpoint intentionally exposes only missing configuration names.
 * Secret values and credential contents are never returned.
 */
export async function GET(request: NextRequest) {
  const origin = request.headers.get("origin");
  const fetchSite = request.headers.get("sec-fetch-site");

  // A direct address-bar navigation is a safe top-level request and commonly
  // sends Sec-Fetch-Site: none without an Origin header. CORS is a fetch
  // response policy, not a reason to block that navigation. Reject requests
  // that explicitly identify a different origin or a cross-site fetch.
  if (
    (origin !== null && origin !== request.nextUrl.origin)
    || fetchSite === "cross-site"
    || fetchSite === "cross-origin"
  ) {
    return Response.json({ ready: false, error: "Cross-origin requests are not allowed." }, {
      status: 403, headers: { "Cache-Control": "private, no-store" },
    });
  }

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
