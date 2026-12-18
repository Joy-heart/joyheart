export const MAX_IMAGES_PER_MESSAGE = 4;

export type ImageDraftState = {
  status: "uploading" | "ready" | "error";
};

export function messageText(body: string | null | undefined) {
  return body ?? "";
}

// Client precheck only. The database still rejects whitespace-only captions
// and empty text messages that have no ready image.
export function imageDraftsSendable(caption: string, drafts: ImageDraftState[]) {
  if (caption.length > 4000) return false;
  if (drafts.some((draft) => draft.status === "uploading")) return false;
  const ready = drafts.filter((draft) => draft.status === "ready").length;
  if (ready > MAX_IMAGES_PER_MESSAGE) return false;
  if (ready === 0) return caption.trim().length > 0;
  if (caption.length > 0 && caption.trim().length === 0) return false;
  return true;
}

export function imageCommitCaption(caption: string) {
  return caption.trim().length === 0 ? "" : caption;
}
