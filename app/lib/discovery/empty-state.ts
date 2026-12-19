import type { PhotoCounts, PublicationStatus } from "@/app/lib/profile/completion";

export type DiscoveryEmptyInput = {
  loadedCount: number;
  visibleCount: number;
  launchOpen: boolean | null;
  detailsSaved: boolean;
  publicationStatus: PublicationStatus | null;
  photos: PhotoCounts;
  completionKnown: boolean;
  compatibilityDone: boolean;
};

export function discoveryEmptyCopy(input: DiscoveryEmptyInput): { title: string; body: string } {
  if (input.loadedCount > 0 && input.visibleCount === 0) {
    return {
      title: "No profiles match these filters",
      body: "These filters only narrow people the server already approved for you. Clear the country, region or city, or widen the age range. Empty location filters mean worldwide.",
    };
  }
  if (!input.completionKnown) {
    return {
      title: "Your profile status could not be checked",
      body: "Discovery could not load your own profile, photos or compatibility answers. Nothing is treated as approved, complete or eligible until that check succeeds.",
    };
  }
  if (!input.detailsSaved) {
    return {
      title: "Finish your profile first",
      body: "Discovery does not show members until your own profile details are saved. This is not a launch delay.",
    };
  }
  const status = input.publicationStatus;
  if (status === "restricted") {
    return {
      title: "This profile cannot use Discovery",
      body: "Your profile is restricted. Other members stay hidden, and your profile is not shown.",
    };
  }
  if (status === "paused") {
    return {
      title: "Your profile is paused",
      body: "A paused profile is not eligible for Discovery. This is not the same as waiting for launch.",
    };
  }
  if (!status || status === "draft") {
    return {
      title: "Your profile is not published",
      body: "Saved details stay private while your profile is a draft. Submit it for review from your account page. You will not appear, and eligible members may stay hidden until your profile is published.",
    };
  }
  if (status === "pending_review") {
    return {
      title: "Your profile is awaiting publication",
      body: "Submission is not publication. JoyHeart still has to publish your profile. Pending photos are not treated as approved.",
    };
  }
  if (status === "published" && input.photos.approved < 1) {
    return {
      title: input.photos.pending > 0 ? "Your photo is awaiting review" : "An approved photo is required",
      body: input.photos.pending > 0
        ? "A photo is waiting for safety review. Waiting photos are never shown in Discovery, and you are not eligible until one is approved."
        : "Discovery requires an approved photo. Upload one from your profile. Rejected photos are not shown and do not meet this requirement.",
    };
  }
  if (!input.compatibilityDone) {
    return {
      title: "Compatibility questions are incomplete",
      body: "Discovery does not treat this profile as eligible until your own compatibility answers are saved. Pending or rejected photos still do not count as approved.",
    };
  }
  if (input.launchOpen === false) {
    return {
      title: "Discovery is not open yet",
      body: "Your profile meets the publication and approved-photo requirements. The global Discovery launch gate is still closed for every member. No private details are shown.",
    };
  }
  if (input.launchOpen === true) {
    return {
      title: "No new profiles right now",
      body: "You have reached the end of the profiles currently available to you. People you have already liked, passed or matched with are not shown again. New profiles will appear when more members meet the safety, publication and mutual-preference requirements. You can review your preferences, then check back later.",
    };
  }
  return {
    title: "Discovery status could not be confirmed",
    body: "Your own profile, approved photo and compatibility answers are on file. This page could not confirm whether Discovery is open, so you are not marked eligible and no members are shown from an unverified launch state.",
  };
}
