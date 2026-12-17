export type ProfileWriteFields = Record<string, unknown>;

type ProfileSaveClient = {
  from: (table: string) => {
    select: (columns: string) => {
      eq: (column: string, value: string) => {
        maybeSingle: () => Promise<{ data: { user_id?: string } | null; error: unknown }>;
      };
    };
    update: (values: ProfileWriteFields) => {
      eq: (column: string, value: string) => Promise<{ error: unknown }>;
    };
    insert: (values: ProfileWriteFields) => Promise<{ error: unknown }>;
  };
};

export function profileSaveDestination(hadProfile: boolean) {
  return hadProfile ? null : "/discover?welcome=1";
}

/** Lookup, then insert or update. Do not call .select() on the write.
 * PostgREST's default for a write is return=minimal, so no row is read back.
 * .select() would add Prefer: return=representation, which is a different request.
 */
export async function saveMemberProfile(client: ProfileSaveClient, userId: string, fields: ProfileWriteFields) {
  const lookup = await client.from("profiles").select("user_id").eq("user_id", userId).maybeSingle();
  if (lookup.error) throw lookup.error;
  const hadProfile = Boolean(lookup.data);
  const write = hadProfile
    ? await client.from("profiles").update(fields).eq("user_id", userId)
    : await client.from("profiles").insert({ user_id: userId, ...fields });
  if (write.error) throw write.error;
  return { hadProfile, destination: profileSaveDestination(hadProfile) };
}

export function describeProfileSaveError(error: unknown) {
  const message = error instanceof Error
    ? error.message
    : error && typeof error === "object" && "message" in error && typeof error.message === "string"
      ? error.message
      : "";
  if (/JOYHEART_PRIVATE_BIRTH_DATE_REQUIRED/i.test(message)) {
    return "Your private date of birth is missing. Sign out, verify your email, and sign in again before saving.";
  }
  if (/null value in column "age"/i.test(message)) {
    return "Your profile could not be saved because your age could not be confirmed from your private date of birth.";
  }
  if (/relation .* does not exist|schema cache/i.test(message)) {
    return "The profile service is not ready yet. The profile database migration must be reviewed and applied before saving.";
  }
  return message || "We could not save your profile. Please try again.";
}
