export const REACTION_KEYS = ["heart", "love", "adore", "laugh", "surprise", "sad", "up", "down"] as const;
export type ReactionKey = (typeof REACTION_KEYS)[number];

export const REACTION_GLYPHS: Record<ReactionKey, string> = {
  heart: "❤️",
  love: "😍",
  adore: "🥰",
  laugh: "😂",
  surprise: "😮",
  sad: "😢",
  up: "👍",
  down: "👎",
};

export const REACTION_LABELS: Record<ReactionKey, string> = {
  heart: "Heart",
  love: "Smiling face with heart eyes",
  adore: "Smiling face with hearts",
  laugh: "Laugh",
  surprise: "Surprised",
  sad: "Sad",
  up: "Thumbs up",
  down: "Thumbs down",
};

export type MessageReaction = {
  message_id: string;
  user_id: string;
  reaction: ReactionKey;
  conversation_id?: string;
};

export function isReactionKey(value: string): value is ReactionKey {
  return (REACTION_KEYS as readonly string[]).includes(value);
}

export function reactionFromRow(row: Record<string, unknown> | null | undefined): MessageReaction | null {
  if (!row || typeof row.message_id !== "string" || typeof row.user_id !== "string" || typeof row.reaction !== "string" || !isReactionKey(row.reaction)) return null;
  return {
    message_id: row.message_id,
    user_id: row.user_id,
    reaction: row.reaction,
    conversation_id: typeof row.conversation_id === "string" ? row.conversation_id : undefined,
  };
}

export function upsertReaction(current: MessageReaction[], reaction: MessageReaction) {
  return [...current.filter((row) => !(row.message_id === reaction.message_id && row.user_id === reaction.user_id)), reaction];
}

export function toggleMemberReaction(current: MessageReaction[], messageId: string, userId: string, reaction: ReactionKey) {
  const existing = current.find((row) => row.message_id === messageId && row.user_id === userId);
  const rest = current.filter((row) => !(row.message_id === messageId && row.user_id === userId));
  if (existing?.reaction === reaction) return rest;
  return [...rest, { message_id: messageId, user_id: userId, reaction }];
}

export function removeReaction(current: MessageReaction[], messageId: string, userId: string) {
  if (!messageId || !userId) return current;
  return current.filter((row) => !(row.message_id === messageId && row.user_id === userId));
}

export function reactionsForMessage(reactions: MessageReaction[], message: { id: string; deleted_at?: string | null }) {
  if (message.deleted_at) return [];
  return reactions.filter((row) => row.message_id === message.id);
}

export function groupedReactions(rows: MessageReaction[], currentUserId: string, otherUserId: string, otherName: string) {
  return REACTION_KEYS.flatMap((key) => {
    const people = rows.filter((row) => row.reaction === key);
    if (people.length === 0) return [];
    const who = people.map((row) => row.user_id === currentUserId ? "You" : row.user_id === otherUserId ? otherName : "Member").join(" and ");
    return [{ key, glyph: REACTION_GLYPHS[key], label: REACTION_LABELS[key], count: people.length, mine: people.some((row) => row.user_id === currentUserId), who }];
  });
}
