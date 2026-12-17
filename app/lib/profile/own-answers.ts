import { compatibilityComplete, PERSONALITY_QUESTION_KEYS } from "./completion.ts";

export type OwnAnswerRow = {
  user_id?: string | null;
  answers?: unknown;
};

export type OwnAnswerRead =
  | { status: "complete" | "incomplete"; keys: string[] }
  | { status: "unknown" };

/** Only the signed-in member's answer row can count. Errors and mismatches stay unknown. */
export function readOwnAnswerKeys(memberId: string | null, row: OwnAnswerRow | null, failed: boolean): OwnAnswerRead {
  if (!memberId || failed) return { status: "unknown" };
  if (row && row.user_id !== memberId) return { status: "unknown" };
  if (!row?.answers || typeof row.answers !== "object" || Array.isArray(row.answers)) {
    return { status: "incomplete", keys: [] };
  }
  const keys = Object.entries(row.answers as Record<string, unknown>)
    .filter(([, value]) => typeof value === "string" && value.trim().length > 0)
    .map(([key]) => key);
  return {
    status: compatibilityComplete(keys) ? "complete" : "incomplete",
    keys,
  };
}

export function allCompatibilityQuestionsAnswered(answers: Record<string, string>) {
  return PERSONALITY_QUESTION_KEYS.every((key) => typeof answers[key] === "string" && answers[key].trim().length > 0);
}
