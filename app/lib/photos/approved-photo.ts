export type ApprovedPhotoCandidate = {
  id: string;
  created_at: string;
  moderation_status: string;
  storage_path?: string | null;
  mime_type?: string | null;
  user_id?: string | null;
};

const DELIVERABLE_TYPES = new Set(["image/jpeg", "image/png", "image/webp"]);

export function normalizedImageType(value: string | null | undefined) {
  const type = value?.split(";")[0]?.trim().toLowerCase() ?? "";
  return DELIVERABLE_TYPES.has(type) ? type : null;
}

// Matches joyheart_get_member_primary_photo: oldest approved row, then lowest id.
// Pending and rejected rows are never selectable.
export function primaryApprovedPhoto<T extends ApprovedPhotoCandidate>(photos: T[]): T | null {
  const approved = photos.filter((photo) => photo.moderation_status === "approved" && photo.id && photo.created_at);
  approved.sort((left, right) => {
    if (left.created_at < right.created_at) return -1;
    if (left.created_at > right.created_at) return 1;
    if (left.id < right.id) return -1;
    if (left.id > right.id) return 1;
    return 0;
  });
  return approved[0] ?? null;
}

export function selectConversationPhoto(input: {
  viewerId: string;
  memberId: string;
  ownPhotos: ApprovedPhotoCandidate[];
  participantPhoto: { storage_path?: string | null; mime_type?: string | null } | null;
}): { storagePath: string; mimeType: string | null } | null {
  if (input.viewerId === input.memberId) {
    const photo = primaryApprovedPhoto(input.ownPhotos.filter((row) => row.user_id === input.viewerId));
    if (!photo?.storage_path) return null;
    return { storagePath: photo.storage_path, mimeType: photo.mime_type ?? null };
  }
  if (!input.participantPhoto?.storage_path) return null;
  return { storagePath: input.participantPhoto.storage_path, mimeType: input.participantPhoto.mime_type ?? null };
}

const PRIVATE_HEADERS = {
  "Cache-Control": "private, no-store",
  "Referrer-Policy": "no-referrer",
  "X-Content-Type-Options": "nosniff",
};

function unavailable() {
  return new Response(null, { status: 404, headers: PRIVATE_HEADERS });
}

export async function deliverApprovedPhoto(options: {
  storagePath: string;
  mimeType: string | null | undefined;
  createSignedUrl: (path: string, expiresIn: number) => Promise<{ data: { signedUrl?: string | null } | null; error: { message: string } | null }>;
  fetchImpl?: (url: string) => Promise<Response>;
  expiresIn?: number;
}) {
  const signed = await options.createSignedUrl(options.storagePath, options.expiresIn ?? 30);
  const signedUrl = signed.data?.signedUrl;
  if (signed.error || !signedUrl) return unavailable();

  let image: Response;
  try {
    image = await (options.fetchImpl ?? fetch)(signedUrl);
  } catch {
    return unavailable();
  }
  if (!image.ok) return unavailable();

  const contentType = normalizedImageType(image.headers.get("content-type")) ?? normalizedImageType(options.mimeType);
  if (!contentType) return unavailable();
  const bytes = await image.arrayBuffer();
  if (bytes.byteLength === 0) return unavailable();

  return new Response(bytes, {
    status: 200,
    headers: { ...PRIVATE_HEADERS, "Content-Type": contentType },
  });
}
