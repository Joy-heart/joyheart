const ALLOWED = new Set(["image/jpeg", "image/png", "image/webp"]);

export function isAllowedPhotoMime(mime: string | null | undefined) {
  return ALLOWED.has(String(mime ?? "").split(";")[0].trim().toLowerCase());
}

export function photoStatusLabel(status: string | null | undefined) {
  switch (status) {
    case "pending":
      return "Waiting for review";
    case "approved":
      return "Approved";
    case "rejected":
      return "Not approved";
    case "removed":
      return "Removed";
    default:
      return "Unknown";
  }
}

export function photoIsPubliclyVisible(status: string | null | undefined) {
  return status === "approved";
}
