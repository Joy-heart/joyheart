/** Tab cycle for a modal. There is no dialog library in this app.
 * A negative currentIndex means focus is on the dialog itself, not a control.
 */
export function nextFocusableIndex(count: number, currentIndex: number, shiftKey: boolean) {
  if (count <= 0) return -1;
  if (currentIndex < 0) return shiftKey ? count - 1 : 0;
  if (shiftKey) return (currentIndex - 1 + count) % count;
  return (currentIndex + 1) % count;
}

export const DIALOG_FOCUSABLE = "a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex='-1'])";

type Connected = { isConnected: boolean };

/** Prefer the control that opened the dialog. If that node was removed with the
 * profile card, use the next card, then a control that stays on the page.
 */
export function restoreDialogFocus<T extends Connected>(
  remembered: T | null | undefined,
  nextCard: T | null | undefined,
  stableControl: T | null | undefined,
  openerRemoved = false,
): T | null {
  if (!openerRemoved && remembered?.isConnected) return remembered;
  if (nextCard?.isConnected) return nextCard;
  if (stableControl?.isConnected) return stableControl;
  return null;
}

/** Where focus goes after Like or Pass once React has committed the new deck.
 * The card that was on screen before that commit must not be used.
 */
export function focusAfterSwipe(action: "like" | "pass", deckSizeAfter: number): "next-card" | "stable-control" {
  if (action !== "like" && action !== "pass") return "stable-control";
  return deckSizeAfter > 0 ? "next-card" : "stable-control";
}

export function focusAfterCommittedDeck<T extends Connected>(
  committedCard: T | null | undefined,
  stableControl: T | null | undefined,
): T | null {
  return restoreDialogFocus(null, committedCard, stableControl, true);
}

export type DialogSession = {
  open: boolean;
  backgroundInert: boolean;
  focus: "dialog" | "control" | "opener" | "next-card" | "stable-control";
  index: number;
};

export function openDialog(): DialogSession {
  return { open: true, backgroundInert: true, focus: "dialog", index: -1 };
}

export function pressDialogKey(
  session: DialogSession,
  key: "Tab" | "Shift+Tab" | "Escape",
  controlCount: number,
  opener: { connected: boolean; removed: boolean; hasNextCard: boolean },
): DialogSession {
  if (!session.open) return session;
  if (key === "Escape") {
    const openerNode = { isConnected: opener.connected };
    const card = opener.hasNextCard ? { isConnected: true } : null;
    const stable = { isConnected: true };
    const choice = restoreDialogFocus(openerNode, card, stable, opener.removed);
    const focus = choice === card ? "next-card" : choice === openerNode ? "opener" : "stable-control";
    return { open: false, backgroundInert: false, focus, index: -1 };
  }
  const index = nextFocusableIndex(controlCount, session.index, key === "Shift+Tab");
  return { open: true, backgroundInert: true, focus: "control", index };
}
