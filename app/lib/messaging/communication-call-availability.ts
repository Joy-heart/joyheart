/**
 * Server-only gate for live audio/video calls.
 * Calls remain unavailable until explicitly enabled and all signaling credentials exist.
 * Never expose this result as a client-controlled permission.
 */
export function areCommunicationCallsAvailable(
  env: Record<string, string | undefined> = process.env,
): boolean {
  return env.JOYHEART_CALLS_ENABLED === "true"
    && Boolean(env.CLOUDFLARE_REALTIME_APP_ID)
    && Boolean(env.CLOUDFLARE_REALTIME_APP_TOKEN)
    && Boolean(env.TURN_TOKEN_ID)
    && Boolean(env.TURN_TOKEN);
}
