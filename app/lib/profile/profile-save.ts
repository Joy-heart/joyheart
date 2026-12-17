import type { SupabaseClient } from "@supabase/supabase-js";

export type EditableProfileFields = {
  display_name: string;
  country: string;
  region: string | null;
  city: string | null;
  bio: string;
  gender: string;
  seeking: string;
  relationship_intention: string;
  interests: string[];
};

export type ProfileSaveResult = {
  hadProfile: boolean;
  recoveredDuplicate: boolean;
  regionStored: boolean;
};

type WriteError = { code?: string; message?: string } | null;

function isUniqueViolation(error: WriteError) {
  const message = error?.message ?? "";
  return error?.code === "23505" || /duplicate key|profiles_pkey|unique constraint/i.test(message);
}

function isMissingRegionColumn(error: WriteError) {
  const message = error?.message ?? "";
  return /column ["']?region["']? .* does not exist|could not find the ['"]region['"] column/i.test(message);
}

async function writeProfile(
  supabase: SupabaseClient,
  userId: string,
  fields: Record<string, unknown>,
  hadProfile: boolean,
) {
  if (hadProfile) {
    return supabase.from("profiles").update(fields).eq("user_id", userId);
  }
  return supabase.from("profiles").insert({ user_id: userId, ...fields });
}

/**
 * Save with a minimal PostgREST response. Age is never sent.
 * A concurrent first insert loses the race on profiles.user_id and is retried as an update.
 * If the reviewed region column is not applied yet, the save is retried without it.
 */
export async function saveMemberProfile(
  supabase: SupabaseClient,
  userId: string,
  fields: EditableProfileFields,
): Promise<ProfileSaveResult> {
  const { data: existing, error: lookupError } = await supabase
    .from("profiles")
    .select("user_id")
    .eq("user_id", userId)
    .maybeSingle();
  if (lookupError) throw lookupError;

  let hadProfile = Boolean(existing);
  let recoveredDuplicate = false;
  const payload: Record<string, unknown> = { ...fields };

  let result = await writeProfile(supabase, userId, payload, hadProfile);
  if (result.error && !hadProfile && isUniqueViolation(result.error)) {
    hadProfile = true;
    recoveredDuplicate = true;
    result = await writeProfile(supabase, userId, payload, true);
  }

  let regionStored = true;
  if (result.error && isMissingRegionColumn(result.error)) {
    const { region: _region, ...withoutRegion } = payload;
    regionStored = false;
    result = await writeProfile(supabase, userId, withoutRegion, hadProfile);
    if (result.error && !hadProfile && isUniqueViolation(result.error)) {
      hadProfile = true;
      recoveredDuplicate = true;
      result = await writeProfile(supabase, userId, withoutRegion, true);
    }
  }

  if (result.error) throw result.error;
  return { hadProfile, recoveredDuplicate, regionStored };
}

export function profileDetailsSavedNotice(input: {
  hadProfile: boolean;
  recoveredDuplicate: boolean;
  regionStored: boolean;
  publicationStatus: string;
}) {
  const regionNote = input.regionStored
    ? ""
    : " Region will be stored after the reviewed location migration is applied.";
  const base = input.hadProfile && !input.recoveredDuplicate
    ? `Changes saved. Your profile is still ${input.publicationStatus.replaceAll("_", " ")}. Saving does not publish it.`
    : "Profile details saved. Next, add a photo. Nothing is published yet.";
  return base + regionNote;
}

/** Shown when the reviewed SQL is not installed. Never treats that as a published profile. */
export function describeReviewSubmitError(message: string) {
  if (/could not find the function|schema cache/i.test(message)) {
    return "Submission is not available until the reviewed profile migration is applied. Your details stay saved as a draft.";
  }
  if (/verify your email|banned|deleted account|active account/i.test(message)) {
    return "Verify your email and use an active account before submitting. A deleted or banned account cannot submit a profile.";
  }
  return message || "We could not submit your profile.";
}

export function describeProfileSaveError(error: unknown): string {
  const message = error instanceof Error
    ? error.message
    : error && typeof error === "object" && "message" in error && typeof error.message === "string"
      ? error.message
      : String(error ?? "");
  if (/failed to fetch|network|load failed|timeout/i.test(message)) {
    return "The connection was interrupted. Your profile was not confirmed as saved. Please try again.";
  }
  if (/JOYHEART_PRIVATE_BIRTH_DATE_REQUIRED|null value in column "age"/i.test(message)) {
    return "A private date of birth is required before your profile can be saved. Complete age verification, then try again.";
  }
  if (/JOYHEART_MINIMUM_AGE_18/i.test(message)) {
    return "JoyHeart is only available to members aged 18 or older.";
  }
  if (/relation "profiles" does not exist/i.test(message)) {
    return "The profile service is not ready yet. The profile database migration must be reviewed and applied before saving.";
  }
  if (/permission denied/i.test(message)) {
    return "You do not have permission to save this profile. Please sign in again.";
  }
  return message || "We could not save your profile. Please try again.";
}
