export const CONVERSATION_THEMES = ["ivory", "evening", "dusk"] as const;
export const NOTIFICATION_MODES = ["all", "muted"] as const;
export const BUILTIN_FILTERS = ["all", "unread", "pinned", "favorites", "archived", "muted"] as const;

export type ConversationTheme = (typeof CONVERSATION_THEMES)[number];
export type NotificationMode = (typeof NOTIFICATION_MODES)[number];
export type BuiltinFilter = (typeof BUILTIN_FILTERS)[number];

export type ConversationPrefs = {
  pinnedAt: string | null;
  favoritedAt: string | null;
  archivedAt: string | null;
  markedUnreadAt: string | null;
  listLabel: string | null;
  notifications: NotificationMode;
  theme: ConversationTheme;
  hiddenBefore: string | null;
  milestoneVisible: boolean;
  safetyReminderDismissedAt: string | null;
};

export type DeskConversation = {
  conversationId: string;
  matchId: string;
  otherMemberId: string;
  displayName: string;
  place: string;
  matchedAt: string;
  unreadCount: number;
  lastMessage: string;
  lastMessageAt: string;
  prefs: ConversationPrefs;
};

export const PREF_FIELDS = "pinned_at,favorited_at,archived_at,marked_unread_at,list_label,notifications,theme,hidden_before,milestone_visible,safety_reminder_dismissed_at";

export const MENU_SECTIONS = [
  { id: "settings", title: "Conversation settings" },
  { id: "privacy", title: "Privacy and security" },
  { id: "notifications", title: "Notifications" },
  { id: "media", title: "Shared media" },
  { id: "search", title: "Search" },
  { id: "personalization", title: "Personalization" },
  { id: "relationship", title: "Relationship tools" },
  { id: "safety", title: "Safety and reporting" },
] as const;

export const ICEBREAKERS = [
  "What does a good evening look like for you?",
  "Which place feels most like you, and why?",
  "What is something small you are looking forward to?",
  "How do you like to spend a quiet Sunday?",
];

export function defaultConversationPrefs(): ConversationPrefs {
  return {
    pinnedAt: null,
    favoritedAt: null,
    archivedAt: null,
    markedUnreadAt: null,
    listLabel: null,
    notifications: "all",
    theme: "ivory",
    hiddenBefore: null,
    milestoneVisible: false,
    safetyReminderDismissedAt: null,
  };
}

export function sanitizeListLabel(value: string | null | undefined) {
  const clean = (value ?? "").replace(/[\u0000-\u001f]/g, "").replace(/\s+/g, " ").trim();
  if (!clean || BUILTIN_FILTERS.includes(clean.toLowerCase() as BuiltinFilter)) return null;
  return clean.slice(0, 40);
}

export function sanitizeTheme(value: string | null | undefined): ConversationTheme {
  return CONVERSATION_THEMES.includes(value as ConversationTheme) ? value as ConversationTheme : "ivory";
}

export function sanitizeNotifications(value: string | null | undefined): NotificationMode {
  return value === "muted" ? "muted" : "all";
}

export function prefsFromRow(row: Record<string, unknown>): ConversationPrefs {
  return {
    pinnedAt: typeof row.pinned_at === "string" ? row.pinned_at : null,
    favoritedAt: typeof row.favorited_at === "string" ? row.favorited_at : null,
    archivedAt: typeof row.archived_at === "string" ? row.archived_at : null,
    markedUnreadAt: typeof row.marked_unread_at === "string" ? row.marked_unread_at : null,
    listLabel: sanitizeListLabel(typeof row.list_label === "string" ? row.list_label : null),
    notifications: sanitizeNotifications(typeof row.notifications === "string" ? row.notifications : null),
    theme: sanitizeTheme(typeof row.theme === "string" ? row.theme : null),
    hiddenBefore: typeof row.hidden_before === "string" ? row.hidden_before : null,
    milestoneVisible: row.milestone_visible === true,
    safetyReminderDismissedAt: typeof row.safety_reminder_dismissed_at === "string" ? row.safety_reminder_dismissed_at : null,
  };
}

export function conversationPrefsFromQuery(result: { data: Record<string, unknown> | null; error: { message: string } | null }) {
  if (result.error) return { prefs: defaultConversationPrefs(), available: false };
  if (!result.data) return { prefs: defaultConversationPrefs(), available: true };
  return { prefs: prefsFromRow(result.data), available: true };
}

export function prefsToRow(userId: string, conversationId: string, prefs: ConversationPrefs) {
  return {
    user_id: userId,
    conversation_id: conversationId,
    pinned_at: prefs.pinnedAt,
    favorited_at: prefs.favoritedAt,
    archived_at: prefs.archivedAt,
    marked_unread_at: prefs.markedUnreadAt,
    list_label: sanitizeListLabel(prefs.listLabel),
    notifications: sanitizeNotifications(prefs.notifications),
    theme: sanitizeTheme(prefs.theme),
    hidden_before: prefs.hiddenBefore,
    milestone_visible: prefs.milestoneVisible === true,
    safety_reminder_dismissed_at: prefs.safetyReminderDismissedAt,
  };
}

export function applyPrefsPatch(current: ConversationPrefs, patch: Partial<ConversationPrefs>): ConversationPrefs {
  const next = { ...current, ...patch };
  next.listLabel = patch.listLabel === undefined ? current.listLabel : sanitizeListLabel(patch.listLabel);
  next.theme = patch.theme === undefined ? current.theme : sanitizeTheme(patch.theme);
  next.notifications = patch.notifications === undefined ? current.notifications : sanitizeNotifications(patch.notifications);
  next.milestoneVisible = patch.milestoneVisible === undefined ? current.milestoneVisible : patch.milestoneVisible === true;
  return next;
}

export function conversationIsUnread(item: Pick<DeskConversation, "unreadCount" | "prefs">) {
  return item.unreadCount > 0 || item.prefs.markedUnreadAt != null;
}

export function sortConversations(items: DeskConversation[]) {
  return [...items].sort((left, right) => {
    const leftPinned = left.prefs.pinnedAt ? 1 : 0;
    const rightPinned = right.prefs.pinnedAt ? 1 : 0;
    if (leftPinned !== rightPinned) return rightPinned - leftPinned;
    if (left.prefs.pinnedAt && right.prefs.pinnedAt && left.prefs.pinnedAt !== right.prefs.pinnedAt) {
      return left.prefs.pinnedAt < right.prefs.pinnedAt ? 1 : -1;
    }
    if (left.lastMessageAt !== right.lastMessageAt) return left.lastMessageAt < right.lastMessageAt ? 1 : -1;
    if (left.matchedAt === right.matchedAt) return left.displayName.localeCompare(right.displayName);
    return left.matchedAt < right.matchedAt ? 1 : -1;
  });
}

export function filterConversations(items: DeskConversation[], query: string, filter: string) {
  const needle = query.trim().toLowerCase();
  const visible = items.filter((item) => {
    const archived = item.prefs.archivedAt != null;
    if (filter === "archived") {
      if (!archived) return false;
    } else if (archived) return false;
    if (filter === "unread" && !conversationIsUnread(item)) return false;
    if (filter === "pinned" && !item.prefs.pinnedAt) return false;
    if (filter === "favorites" && !item.prefs.favoritedAt) return false;
    if (filter === "muted" && item.prefs.notifications !== "muted") return false;
    if (!BUILTIN_FILTERS.includes(filter as BuiltinFilter) && item.prefs.listLabel !== filter) return false;
    if (!needle) return true;
    const haystack = [item.displayName, item.place, item.prefs.listLabel ?? ""].join(" ").toLowerCase();
    return haystack.includes(needle);
  });
  return sortConversations(visible);
}

export function listLabels(items: DeskConversation[]) {
  return [...new Set(items.map((item) => item.prefs.listLabel).filter((label): label is string => Boolean(label)))].sort((a, b) => a.localeCompare(b));
}

export function visibleMessages<T extends { created_at: string }>(messages: T[], hiddenBefore: string | null) {
  if (!hiddenBefore) return messages;
  return messages.filter((message) => message.created_at > hiddenBefore);
}

export function replyExcerpt(body: string | null | undefined, max = 140) {
  const clean = (body ?? "").replace(/\s+/g, " ").trim();
  if (clean.length <= max) return clean;
  return clean.slice(0, max - 1) + "…";
}

const LINK_PATTERN = /https?:\/\/[^\s<>"']+/gi;

export function extractSharedLinks(messages: { body: string; deleted_at?: string | null }[]) {
  const seen = new Set<string>();
  const links: string[] = [];
  for (const message of messages) {
    if (message.deleted_at) continue;
    for (const match of (message.body ?? "").matchAll(LINK_PATTERN)) {
      const url = match[0].replace(/[),.]+$/, "");
      if (seen.has(url)) continue;
      seen.add(url);
      links.push(url);
      if (links.length >= 50) return links;
    }
  }
  return links;
}

export function searchMessages<T extends { body: string; created_at: string; deleted_at?: string | null }>(messages: T[], query: string, day: string) {
  const needle = query.trim().toLowerCase();
  if (!needle && !day) return [];
  return messages.filter((message) => {
    if (message.deleted_at) return false;
    if (day && !message.created_at.startsWith(day)) return false;
    if (needle && !(message.body ?? "").toLowerCase().includes(needle)) return false;
    return true;
  });
}

type PrefsWriter = {
  from: (table: string) => {
    upsert: (row: Record<string, unknown>, options: { onConflict: string }) => PromiseLike<{ error: { message: string } | null }>;
  };
};

export async function saveConversationPrefs(client: PrefsWriter, userId: string, conversationId: string, prefs: ConversationPrefs) {
  const { error } = await client.from("conversation_member_prefs").upsert(prefsToRow(userId, conversationId, prefs), { onConflict: "user_id,conversation_id" });
  return { ok: !error };
}
