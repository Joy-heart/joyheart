const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type PhotoReviewInput = {
  photoId: unknown;
  decision: unknown;
  reason?: unknown;
};

export type PhotoReviewResult =
  | { ok: true; photoId: string; decision: "approved" | "rejected"; reason: string | null }
  | { ok: false; error: string };

/**
 * Validates a staff photo review request.
 * Approval accepts an omitted or null reason (stored as null).
 * Rejection requires a non-empty trimmed reason of at most 500 characters.
 */
export function validatePhotoReview(input: PhotoReviewInput): PhotoReviewResult {
  const { photoId, decision, reason } = input;
  if (typeof photoId !== "string" || !UUID_RE.test(photoId)) {
    return { ok: false, error: "Invalid photo review details." };
  }
  if (decision !== "approved" && decision !== "rejected") {
    return { ok: false, error: "Invalid photo review details." };
  }
  if (reason !== undefined && reason !== null && typeof reason !== "string") {
    return { ok: false, error: "Invalid photo review details." };
  }
  const trimmed = typeof reason === "string" ? reason.trim() : null;
  if (trimmed !== null && trimmed.length > 500) {
    return { ok: false, error: "Invalid photo review details." };
  }
  if (decision === "rejected" && !trimmed) {
    return { ok: false, error: "Invalid photo review details." };
  }
  return { ok: true, photoId, decision, reason: trimmed };
}
