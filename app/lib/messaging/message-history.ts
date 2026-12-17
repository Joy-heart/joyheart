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
