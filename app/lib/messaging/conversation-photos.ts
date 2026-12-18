export type MessagePhotoSide = "left" | "right";

const GENERIC_NAMES = new Set(["you", "your match"]);
const DELIVERED_IMAGE_TYPES = new Set(["image/jpeg", "image/png", "image/webp"]);

function isDeliveredImage(type: string | null) {
  const base = type?.split(";")[0]?.trim().toLowerCase() ?? "";
  return DELIVERED_IMAGE_TYPES.has(base);
}

export function initialsFromName(name: string) {
  const trimmed = name.trim();
  if (!trimmed || GENERIC_NAMES.has(trimmed.toLowerCase())) return "";
  const words = trimmed.split(/\s+/).filter((word) => /[A-Za-z0-9]/.test(word));
  if (words.length === 0) return "";
  const first = words[0].match(/[A-Za-z0-9]/)?.[0] ?? "";
  const second = words.length > 1 ? words[words.length - 1].match(/[A-Za-z0-9]/)?.[0] ?? "" : "";
  return (first + second).toUpperCase();
}

export function messagePhotoPlacement(senderId: string, currentUserId: string): { side: MessagePhotoSide; own: boolean } {
  const own = senderId === currentUserId;
  return { side: own ? "right" : "left", own };
}

export function conversationPhotoRequests(currentUserId: string, otherMemberId: string) {
  return [currentUserId, otherMemberId].map((memberId) => ({
    memberId,
    path: `/api/profile-photos/conversation/${encodeURIComponent(memberId)}`,
  }));
}

export function avatarDisplay(loaded: string | null | undefined, imageFailed: boolean) {
  return loaded && !imageFailed ? "photo" as const : "fallback" as const;
}

export async function loadConversationPhotos(
  currentUserId: string,
  otherMemberId: string,
  fetchImpl: (url: string) => Promise<Response> = fetch,
  createUrl: (blob: Blob) => string = (blob) => URL.createObjectURL(blob),
) {
  const loaded: Record<string, string | null> = {};
  await Promise.all(conversationPhotoRequests(currentUserId, otherMemberId).map(async (request) => {
    try {
      const response = await fetchImpl(request.path);
      if (!response.ok || !isDeliveredImage(response.headers.get("content-type"))) {
        loaded[request.memberId] = null;
        return;
      }
      const blob = await response.blob();
      loaded[request.memberId] = blob.size > 0 ? createUrl(blob) : null;
    } catch {
      loaded[request.memberId] = null;
    }
  }));
  return loaded;
}
