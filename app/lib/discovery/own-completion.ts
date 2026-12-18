import { compatibilityComplete, countPhotos, emptyPhotoCounts, type PhotoCounts } from "../profile/completion.ts";

export type OwnPhotoRow = { user_id?: string | null; moderation_status?: string | null };
export type OwnAnswerRow = { user_id?: string | null; answers?: Record<string, unknown> | null };

export type OwnDiscoveryState = {
  completionKnown: boolean;
  detailsSaved: boolean;
  publicationStatus: string | null;
  photos: PhotoCounts;
  answeredQuestionKeys: string[];
  compatibilityDone: boolean;
  launchOpen: boolean | null;
};

export function emptyOwnDiscoveryState(): OwnDiscoveryState {
  return {
    completionKnown: false,
    detailsSaved: false,
    publicationStatus: null,
    photos: emptyPhotoCounts(),
    answeredQuestionKeys: [],
    compatibilityDone: false,
    launchOpen: null,
  };
}

function ownAnswerKeys(memberId: string, answers: OwnAnswerRow | null) {
  if (!answers || answers.user_id !== memberId || !answers.answers || typeof answers.answers !== "object") return [];
  return Object.entries(answers.answers)
    .filter(([, value]) => typeof value === "string" && value.trim().length > 0)
    .map(([key]) => key);
}

/**
 * Completion for Discovery uses only rows whose user_id is the authenticated
 * member. Query errors stay unknown instead of looking complete. RLS remains
 * the database control; this filter is the client check.
 */
export function interpretOwnDiscoveryQueries(input: {
  memberId: string | null;
  profile: { user_id?: string | null } | null;
  profileError: boolean;
  photos: OwnPhotoRow[] | null;
  photosError: boolean;
  answers: OwnAnswerRow | null;
  answersError: boolean;
  publicationStatus: string | null;
  settingsError: boolean;
  launchOpen: boolean | null;
  launchError: boolean;
}): OwnDiscoveryState {
  if (!input.memberId || input.profileError || input.photosError || input.answersError || input.settingsError) {
    return emptyOwnDiscoveryState();
  }
  const ownProfile = input.profile?.user_id === input.memberId;
  const ownPhotos = (input.photos ?? []).filter((row) => row.user_id === input.memberId);
  const answeredQuestionKeys = ownAnswerKeys(input.memberId, input.answers);
  return {
    completionKnown: true,
    detailsSaved: ownProfile,
    publicationStatus: ownProfile ? input.publicationStatus : null,
    photos: countPhotos(ownPhotos.map((row) => String(row.moderation_status ?? ""))),
    answeredQuestionKeys,
    compatibilityDone: compatibilityComplete(answeredQuestionKeys),
    launchOpen: input.launchError || typeof input.launchOpen !== "boolean" ? null : input.launchOpen,
  };
}
