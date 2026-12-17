/** Columns an authenticated member is allowed to read back after a profile write.
 * Returning every column fails because gender, seeking and publication fields
 * are not selectable. PostgREST then rolls the INSERT or UPDATE back.
 */
export const PROFILE_SAVE_RETURNING = "user_id";

export function profileSaveDestination(hadProfile: boolean) {
  return hadProfile ? null : "/discover?welcome=1";
}

export function describeProfileSaveError(error: unknown) {
  const message = error instanceof Error
    ? error.message
    : error && typeof error === "object" && "message" in error && typeof error.message === "string"
      ? error.message
      : "";
  if (/permission denied/i.test(message)) {
    return "Your profile could not be saved because a private field was included in the response. Please try again.";
  }
  if (/JOYHEART_PRIVATE_BIRTH_DATE_REQUIRED/i.test(message)) {
    return "Your private date of birth is missing. Sign out, verify your email, and sign in again before saving.";
  }
  if (/relation .*profiles.* does not exist|schema cache/i.test(message)) {
    return "The profile service is not ready yet. The profile database migration must be reviewed and applied before saving.";
  }
  return message || "We could not save your profile. Please try again.";
}
