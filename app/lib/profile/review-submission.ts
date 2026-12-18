import { PERSONALITY_QUESTION_KEYS } from "./completion.ts";

/** Statuses that qualify a photo for submission. Pending is not approved. */
export const QUALIFYING_UPLOAD_STATUSES = ["pending", "approved"] as const;

export type ReviewSubmissionInput = {
  actorId: string | null;
  profileUserId: string | null;
  publicationStatus: string | null;
  displayName: string | null;
  country: string | null;
  gender: string | null;
  seeking: string | null;
  relationshipIntention: string | null;
  age: number | null;
  dateOfBirth: string | null;
  photoStatuses: string[];
  answerKeys: string[];
  today?: string;
  emailConfirmed: boolean;
  accountDeleted: boolean;
  accountBanned: boolean;
};

export type ReviewSubmissionDecision =
  | { ok: true; status: "pending_review" | "published" | "photo_pending" | "not_ready"; changed: boolean }
  | { ok: false; reason: "unauthenticated" | "unauthorized" | "ineligible-account" | "missing-profile" | "not-draft" | "incomplete-profile" | "missing-photo" | "missing-compatibility" };

function trimmedLength(value: string | null, min: number, max: number) {
  const length = (value ?? "").trim().length;
  return length >= min && length <= max;
}

/** Mirrors private.joyheart_is_match_eligible's date-of-birth window. */
export function privateDobIsAdult(dateOfBirth: string | null, today: string) {
  if (!dateOfBirth || !/^\d{4}-\d{2}-\d{2}$/.test(dateOfBirth) || !/^\d{4}-\d{2}-\d{2}$/.test(today)) return false;
  const [year, month, day] = today.split("-").map(Number);
  const adultOn = new Date(Date.UTC(year - 18, month - 1, day)).toISOString().slice(0, 10);
  const olderThan = new Date(Date.UTC(year - 121, month - 1, day)).toISOString().slice(0, 10);
  return dateOfBirth <= adultOn && dateOfBirth > olderThan;
}

export function hasQualifyingUpload(photoStatuses: string[]) {
  return photoStatuses.some((status) => status === "pending" || status === "approved");
}

/**
 * Pure mirror of joyheart_submit_profile_for_review. The database function is
 * the authority. Fully eligible profiles with an approved photo publish automatically.
 */
export function reviewSubmissionDecision(input: ReviewSubmissionInput): ReviewSubmissionDecision {
  if (!input.actorId) return { ok: false, reason: "unauthenticated" };
  if (input.emailConfirmed !== true || input.accountDeleted === true || input.accountBanned === true) {
    return { ok: false, reason: "ineligible-account" };
  }
  if (!input.profileUserId || input.profileUserId !== input.actorId) {
    return { ok: false, reason: input.profileUserId ? "unauthorized" : "missing-profile" };
  }
  if (input.publicationStatus === "published" || input.publicationStatus === "pending_review") {
    return { ok: true, status: input.publicationStatus, changed: false };
  }
  if (input.publicationStatus !== "draft") return { ok: false, reason: "not-draft" };

  const today = input.today ?? "2026-12-17";
  const fieldsOk = trimmedLength(input.displayName, 2, 60)
    && trimmedLength(input.country, 2, 80)
    && trimmedLength(input.gender, 1, 40)
    && trimmedLength(input.seeking, 1, 40)
    && trimmedLength(input.relationshipIntention, 2, 80)
    && typeof input.age === "number"
    && input.age >= 18
    && input.age <= 120
    && privateDobIsAdult(input.dateOfBirth, today);
  if (!fieldsOk) return { ok: false, reason: "incomplete-profile" };
  if (!hasQualifyingUpload(input.photoStatuses)) return { ok: false, reason: "missing-photo" };

  const present = new Set(input.answerKeys);
  if (!PERSONALITY_QUESTION_KEYS.every((key) => present.has(key))) {
    return { ok: false, reason: "missing-compatibility" };
  }
  const hasApprovedPhoto = input.photoStatuses.includes("approved");
  const hasPendingPhoto = input.photoStatuses.includes("pending");
  if (hasApprovedPhoto) {
    return { ok: true, status: "published", changed: true };
  }
  if (hasPendingPhoto) {
    return { ok: true, status: "photo_pending", changed: false };
  }
  return { ok: true, status: "pending_review", changed: true };
}
