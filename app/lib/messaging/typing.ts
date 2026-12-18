export const TYPING_IDLE_MS = 2500;
export const TYPING_TOPIC_PREFIX = "joyheart-typing:";
const CONVERSATION_ID = /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/;

export type TypingLink = "joining" | "subscribed" | "closed" | "error";

export function typingTopic(conversationId: string) {
  if (!CONVERSATION_ID.test(conversationId)) return null;
  return TYPING_TOPIC_PREFIX + conversationId;
}

export function typingPayload() {
  return { typing: true as const };
}

export function shouldRefreshTyping(lastSentAt: number, now: number, idleMs = TYPING_IDLE_MS) {
  return now - lastSentAt >= idleMs;
}

export function typingStatusFromChannel(status: string, previous: TypingLink = "joining"): TypingLink {
  if (status === "SUBSCRIBED") return "subscribed";
  if (status === "CLOSED") return "closed";
  if (status === "CHANNEL_ERROR" || status === "TIMED_OUT") return "error";
  return previous;
}

export function canSendTyping(status: TypingLink, conversationOpen: boolean) {
  return conversationOpen && status === "subscribed";
}

export function otherIsTyping(state: Record<string, Array<{ typing?: boolean }>>, currentUserId: string, otherMemberId: string) {
  if (!otherMemberId || otherMemberId === currentUserId) return false;
  return (state[otherMemberId] ?? []).some((entry) => entry.typing === true);
}
