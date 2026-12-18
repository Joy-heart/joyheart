export const OPENING_MODES = ["quick_spark", "deep_dive"] as const;
export type OpeningMode = (typeof OPENING_MODES)[number];
export const OPENING_STATUSES = ["choosing", "answering", "revealed", "skipped", "exited"] as const;
export type OpeningStatus = (typeof OPENING_STATUSES)[number];

export const QUICK_SPARK_LIMIT = 600;
export const DEEP_DIVE_LIMIT = 2000;

export function answerLimit(mode: OpeningMode) {
  return mode === "deep_dive" ? DEEP_DIVE_LIMIT : QUICK_SPARK_LIMIT;
}

export function partnerAnswerVisible(revealedAt: string | null) {
  return revealedAt != null && revealedAt !== "";
}

export function displayAnswer(session: { status: OpeningStatus; revealed_at: string | null; my_answer: string | null; partner_answer: string | null }, which: "mine" | "partner") {
  if (which === "partner") return partnerAnswerVisible(session.revealed_at) ? session.partner_answer : null;
  if (session.status === "skipped" || session.status === "exited") return null;
  return session.my_answer;
}

export function canOfferReveal(session: { status: OpeningStatus; mine_submitted: boolean; partner_submitted: boolean; revealed_at: string | null }) {
  return session.status === "answering" && session.mine_submitted && session.partner_submitted && !partnerAnswerVisible(session.revealed_at);
}

export function followUpSuggestions<T extends { id: string; mode: OpeningMode; category: string; question: string }>(prompts: T[], current: { id: string; mode: OpeningMode; category: string; follow_up: string | null }) {
  const extra = prompts.filter((prompt) => prompt.id !== current.id && prompt.mode === current.mode && prompt.category === current.category).slice(0, current.follow_up ? 1 : 2);
  return [...(current.follow_up ? [current.follow_up] : []), ...extra.map((prompt) => prompt.question)].slice(0, 2);
}

export function openingEventIsSafe(payload: Record<string, unknown>) {
  const blocked = ["answer_body", "my_answer", "partner_answer", "body"];
  return blocked.every((key) => payload[key] == null);
}

export function staffPromptAccess(role: string | null): "none" | "read" | "edit" | "manage" {
  if (role === "moderator") return "read";
  if (role === "admin") return "edit";
  if (role === "super_admin") return "manage";
  return "none";
}
