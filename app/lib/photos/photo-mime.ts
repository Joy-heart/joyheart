const JPEG_ALIASES = new Set([
  "image/jpg",
  "image/pjpeg",
  "image/x-jpeg",
  "image/x-citrix-jpeg",
]);

/** Browser file types that do not identify a specific image format. */
export function isGenericPhotoMime(value: string) {
  return value === "" || value === "application/octet-stream" || value === "binary/octet-stream";
}

/**
 * Browsers do not agree on JPEG MIME names. `image/jpg` is common and is
 * still a JPEG. Anything else is returned unchanged, lowercased, with
 * parameters such as `charset` removed.
 */
export function canonicalPhotoMime(value: string | null | undefined) {
  const base = String(value ?? "").split(";")[0].trim().toLowerCase();
  if (JPEG_ALIASES.has(base)) return "image/jpeg";
  if (base === "image/x-png") return "image/png";
  if (base === "image/x-webp") return "image/webp";
  return base;
}


export function isSupportedPhotoFile(name: string, declaredMime: string | null | undefined) {
  const mime = canonicalPhotoMime(declaredMime);
  if (mime === "image/jpeg" || mime === "image/png" || mime === "image/webp") return true;
  if (!isGenericPhotoMime(mime)) return false;
  const lowerName = name.toLowerCase();
  return lowerName.endsWith(".jpg") || lowerName.endsWith(".jpeg") || lowerName.endsWith(".png") || lowerName.endsWith(".webp");
}
