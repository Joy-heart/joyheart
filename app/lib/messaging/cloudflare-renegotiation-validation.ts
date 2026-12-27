/** Pure validation helpers for Cloudflare Realtime renegotiation responses. */
export function cloudflareProviderHttpStatus(error: unknown): number | null {
  if (!(error instanceof Error)) return null;
  const match = error.message.match(/Cloudflare Realtime request failed \((\d{3})\)/);
  return match ? Number(match[1]) : null;
}

export function isValidCloudflareRenegotiationResult(value: unknown): value is Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const result = value as Record<string, unknown>;
  if ("errorCode" in result || "errorDescription" in result || "errors" in result) return false;
  // Cloudflare may return additional metadata. If it includes a session
  // description, it must be a valid SDP answer.
  if ("sessionDescription" in result) {
    const description = result.sessionDescription;
    if (!description || typeof description !== "object" || Array.isArray(description)) return false;
    const candidate = description as Record<string, unknown>;
    if (candidate.type !== "answer" || typeof candidate.sdp !== "string" || candidate.sdp.length === 0) return false;
  }
  return true;
}
