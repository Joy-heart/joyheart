export const PERSONALITY_QUESTION_KEYS = [
  "communication",
  "weekend",
  "conflict",
  "values",
  "affection",
  "pace",
] as const;

export type PublicationStatus = "draft" | "pending_review" | "published" | "paused" | "restricted" | string;

export type PhotoCounts = {
  pending: number;
  approved: number;
  rejected: number;
  removed: number;
};

export type CompletionInput = {
  detailsSaved: boolean;
  publicationStatus: PublicationStatus | null;
  photos: PhotoCounts;
  answeredQuestionKeys: string[];
  discoveryLaunchOpen: boolean | null;
  /** False when the member's own answers could not be loaded. Defaults to known. */
  compatibilityKnown?: boolean;
  /** False when the member's own photos could not be loaded. Defaults to known. */
  photosKnown?: boolean;
};

export type NextStepId =
  | "save-details"
  | "upload-photo"
  | "compatibility"
  | "compatibility-unknown"
  | "photos-unknown"
  | "submit-review"
  | "awaiting-publication"
  | "awaiting-photo-review"
  | "paused"
  | "restricted"
  | "discover"
  | "discover-closed"
  | "discover-unknown";

export type NextStep = {
  id: NextStepId;
  title: string;
  message: string;
  href: string | null;
};

export function emptyPhotoCounts(): PhotoCounts {
  return { pending: 0, approved: 0, rejected: 0, removed: 0 };
}

export function countPhotos(statuses: string[] | null | undefined): PhotoCounts {
  const counts = emptyPhotoCounts();
  for (const status of statuses ?? []) {
    if (status === "pending" || status === "approved" || status === "rejected" || status === "removed") {
      counts[status] += 1;
    }
  }
  return counts;
}

export function compatibilityComplete(keys: string[] | null | undefined) {
  const present = new Set(keys ?? []);
  return PERSONALITY_QUESTION_KEYS.every((key) => present.has(key));
}

export function activePhotoCount(photos: PhotoCounts) {
  return photos.pending + photos.approved + photos.rejected;
}

/** What the member should do next. Never claims they are discoverable when they are not. */
export function nextProfileStep(input: CompletionInput): NextStep {
  if (!input.detailsSaved) {
    return {
      id: "save-details",
      title: "Save your profile details",
      message: "Your details are not saved yet. Nothing is published, and you are not visible in Discovery.",
      href: "#profile-details",
    };
  }
  const photos = input.photos;
  if (input.photosKnown === false) {
    return {
      id: "photos-unknown",
      title: "Photos could not be checked",
      message: "Your own photos could not be loaded, so none are treated as uploaded, approved or complete.",
      href: "#profile-photos",
    };
  }
  const hasUploaded = photos.pending + photos.approved > 0;
  if (!hasUploaded) {
    return {
      id: "upload-photo",
      title: "Add a profile photo",
      message: photos.rejected > 0
        ? "A previous photo was not approved. Add a new photo. Unapproved photos are never shown in Discovery."
        : "Add a photo of yourself. It stays private until JoyHeart approves it.",
      href: "#profile-photos",
    };
  }
  if (input.compatibilityKnown === false) {
    return {
      id: "compatibility-unknown",
      title: "Compatibility answers could not be checked",
      message: "Your own answers could not be loaded, so they are not treated as complete.",
      href: "#profile-compatibility",
    };
  }
  if (!compatibilityComplete(input.answeredQuestionKeys)) {
    return {
      id: "compatibility",
      title: "Complete compatibility questions",
      message: "Your answers stay private and are saved to your account only.",
      href: "#profile-compatibility",
    };
  }
  const status = input.publicationStatus ?? "draft";
  if (status === "restricted") {
    return {
      id: "restricted",
      title: "Profile restricted",
      message: "This profile cannot be submitted or shown. Contact JoyHeart support if you need help.",
      href: null,
    };
  }
  if (status === "paused") {
    return {
      id: "paused",
      title: "Profile paused",
      message: "Your profile is paused and is not shown in Discovery. Publication changes are made by JoyHeart, not from this form.",
      href: null,
    };
  }
  if (status === "draft") {
    return {
      id: "submit-review",
      title: "Submit your profile",
      message: "Saving details does not publish your profile. Submit it when you are ready. Fully eligible profiles with an approved photo are published automatically. Pending photos keep the profile unpublished.",
      href: "#profile-review",
    };
  }
  if (status === "pending_review") {
    return {
      id: "awaiting-publication",
      title: "Waiting for review",
      message: "Your profile is being checked. Fully eligible profiles with an approved photo are published automatically. Staff review is required for other cases.",
      href: null,
    };
  }
  if (status === "published" && photos.approved < 1) {
    return {
      id: "awaiting-photo-review",
      title: "Photo still in review",
      message: photos.pending > 0
        ? "Your profile is published, but you need an approved photo before Discovery can include you. A waiting photo is not an approved photo."
        : "Your profile is published, but no approved photo is on file. Add a photo and wait for safety review.",
      href: "#profile-photos",
    };
  }
  if (status === "published" && photos.approved > 0 && input.discoveryLaunchOpen === false) {
    return {
      id: "discover-closed",
      title: "Discovery is not open yet",
      message: "Your profile is published and has an approved photo. Discovery is still closed for everyone, so other members cannot see you yet. This is not a problem with your profile.",
      href: "/discover",
    };
  }
  if (status === "published" && photos.approved > 0 && input.discoveryLaunchOpen !== true) {
    return {
      id: "discover-unknown",
      title: "Discovery status could not be confirmed",
      message: "Your profile is published and has an approved photo. This page could not confirm whether Discovery is open, so you are not marked eligible.",
      href: null,
    };
  }
  return {
    id: "discover",
    title: "Open Discovery",
    message: "You meet the profile requirements to use Discovery. Other members still only appear when mutual preferences, age, photos and safety rules allow it.",
    href: "/discover",
  };
}

/** Move only while a required onboarding step is still unfinished. A completed profile stays where it is. */
export function onboardingDestination(step: NextStep): string | null {
  switch (step.id) {
    case "upload-photo":
    case "compatibility":
    case "compatibility-unknown":
    case "photos-unknown":
    case "submit-review":
    case "awaiting-photo-review":
      return step.href;
    default:
      return null;
  }
}

export function moveToProfileStep(href: string | null) {
  if (!href || !href.startsWith("#") || typeof document === "undefined") return;
  document.getElementById(href.slice(1))?.scrollIntoView({ block: "start" });
  if (window.location.hash !== href) window.history.replaceState(null, "", href);
}

export function completionChecklist(input: CompletionInput) {
  const photos = input.photos;
  return [
    { id: "details", label: "Profile details saved", done: input.detailsSaved },
    { id: "photo-uploaded", label: "Photo uploaded", done: photos.pending + photos.approved + photos.rejected > 0 },
    { id: "photo-pending", label: "Photo awaiting review", done: photos.pending > 0, note: photos.pending > 0 ? "Not shown publicly" : "" },
    { id: "photo-approved", label: "Photo approved", done: photos.approved > 0 },
    { id: "compatibility", label: "Compatibility completed", done: input.compatibilityKnown !== false && compatibilityComplete(input.answeredQuestionKeys), note: input.compatibilityKnown === false ? "Could not be checked" : "" },
    { id: "published", label: "Profile published", done: input.publicationStatus === "published" },
    {
      id: "eligible",
      label: "Eligible for Discovery",
      done: input.publicationStatus === "published"
        && photos.approved > 0
        && compatibilityComplete(input.answeredQuestionKeys)
        && input.discoveryLaunchOpen === true,
      note: input.discoveryLaunchOpen === false ? "Launch gate closed" : input.discoveryLaunchOpen === true ? "" : "Launch status unconfirmed",
    },
  ];
}
