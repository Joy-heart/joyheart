export type PhotoUploadFailureCode = "INVALID_IMAGE" | "PROCESS_FAILED";

/** Only malformed/unsupported user input is an invalid image. Codec startup,
 * WASM loading, encoding and integrity failures are server processing failures. */
export function classifyPhotoUploadFailure(error: unknown): PhotoUploadFailureCode {
  if (!error || typeof error !== "object") return "PROCESS_FAILED";
  const candidate = error as { name?: unknown; stage?: unknown };
  if (candidate.name !== "PhotoValidationError") return "PROCESS_FAILED";
  return candidate.stage === "input" || candidate.stage === "header" || candidate.stage === "decode"
    ? "INVALID_IMAGE"
    : "PROCESS_FAILED";
}
