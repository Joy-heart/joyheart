import { PREF_FIELDS, conversationPrefsFromQuery, type ConversationPrefs } from "./conversation-desk.ts";

export type HistoryMessage = {
  id: string;
  created_at: string;
};

export function compareMessages(left: HistoryMessage, right: HistoryMessage) {
  if (left.created_at < right.created_at) return -1;
  if (left.created_at > right.created_at) return 1;
  if (left.id < right.id) return -1;
  if (left.id > right.id) return 1;
  return 0;
}

export function chronological<T extends HistoryMessage>(messages: T[]) {
  return [...messages].sort(compareMessages);
}

export function mergeMessages<T extends HistoryMessage>(current: T[], incoming: T[]) {
  const byId = new Map<string, T>();
  for (const message of current) byId.set(message.id, message);
  for (const message of incoming) {
    const existing = byId.get(message.id);
    byId.set(message.id, existing ? { ...existing, ...message } : message);
  }
  return chronological([...byId.values()]);
}

export function olderMessageFilter(oldest: HistoryMessage) {
  const stamp = `"${oldest.created_at}"`;
  return `created_at.lt.${stamp},and(created_at.eq.${stamp},id.lt.${oldest.id})`;
}

export function preservedScrollTop(previousHeight: number, previousTop: number, nextHeight: number) {
  return Math.max(0, nextHeight - previousHeight + previousTop);
}

export type ChatMessage = HistoryMessage & {
  sender_id: string;
  body: string;
  delivered_at?: string | null;
  read_at?: string | null;
  reply_to_message_id?: string | null;
  edited_at?: string | null;
  deleted_at?: string | null;
};

// The conversation page must read this string from a module that is not a
// client component. PostgREST calls String methods on the column list.
export const MESSAGE_FIELDS = "id,sender_id,body,created_at,delivered_at,read_at,reply_to_message_id,edited_at,deleted_at";

type QueryError = { message: string };
type QueryResult<T> = { data: T | null; error: QueryError | null };

export type ConversationReader = {
  auth: { getUser: () => Promise<{ data: { user: { id: string } | null } }> };
  from: (table: string) => {
    select: (fields: string) => any;
    eq: (column: string, value: string) => any;
    order: (column: string, options: { ascending: boolean }) => any;
    limit: (count: number) => any;
    maybeSingle: () => Promise<QueryResult<Record<string, unknown>>>;
    then: PromiseLike<QueryResult<unknown[]>>["then"];
  };
};

export type LoadedConversation =
  | { status: "unauthenticated" }
  | { status: "not-found" }
  | { status: "unavailable" }
  | {
      status: "ready";
      conversationId: string;
      matchId: string;
      currentUserId: string;
      otherMemberId: string;
      displayName: string;
      currentDisplayName: string;
      matchedAt: string | null;
      prefs: ConversationPrefs;
      prefsAvailable: boolean;
      messages: ChatMessage[];
      hasMore: boolean;
    };

export function profileName(value: unknown, fallback: string) {
  return typeof value === "string" && value.trim() ? value.trim() : fallback;
}

export async function loadMemberConversation(supabase: ConversationReader, conversationId: string): Promise<LoadedConversation> {
  try {
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) return { status: "unauthenticated" };

    const conversationQuery = await supabase.from("conversations").select("id,match_id").eq("id", conversationId).maybeSingle();
    if (conversationQuery.error) return { status: "unavailable" };
    const conversation = conversationQuery.data;
    if (!conversation || typeof conversation.match_id !== "string") return { status: "not-found" };

    const matchQuery = await supabase.from("profile_matches").select("member_low,member_high,status").eq("id", conversation.match_id).maybeSingle();
    if (matchQuery.error) return { status: "unavailable" };
    const match = matchQuery.data;
    const memberLow = typeof match?.member_low === "string" ? match.member_low : "";
    const memberHigh = typeof match?.member_high === "string" ? match.member_high : "";
    if (!match || match.status !== "active" || (user.id !== memberLow && user.id !== memberHigh)) return { status: "not-found" };

    const matchedAt = typeof match.created_at === "string" ? match.created_at : null;
    const otherId = user.id === memberLow ? memberHigh : memberLow;
    const [otherProfileQuery, selfProfileQuery, messageQuery, prefsQuery] = await Promise.all([
      supabase.from("profiles").select("display_name").eq("user_id", otherId).maybeSingle(),
      supabase.from("profiles").select("display_name").eq("user_id", user.id).maybeSingle(),
      supabase.from("messages").select(MESSAGE_FIELDS).eq("conversation_id", conversationId).order("created_at", { ascending: false }).order("id", { ascending: false }).limit(100),
      supabase.from("conversation_member_prefs").select(PREF_FIELDS).eq("conversation_id", conversationId).eq("user_id", user.id).maybeSingle(),
    ]);
    if (otherProfileQuery.error || messageQuery.error) return { status: "unavailable" };

    const history = chronological((messageQuery.data ?? []) as ChatMessage[]);
    const displayName = profileName(otherProfileQuery.data?.display_name, "Your match");
    const currentDisplayName = selfProfileQuery.error ? "You" : profileName(selfProfileQuery.data?.display_name, "You");
    const prefsState = conversationPrefsFromQuery({ data: prefsQuery.data, error: prefsQuery.error });
    return {
      status: "ready",
      conversationId,
      matchId: conversation.match_id,
      currentUserId: user.id,
      otherMemberId: otherId,
      displayName,
      currentDisplayName,
      matchedAt,
      prefs: prefsState.prefs,
      prefsAvailable: prefsState.available,
      messages: history,
      hasMore: history.length === 100,
    };
  } catch {
    return { status: "unavailable" };
  }
}

