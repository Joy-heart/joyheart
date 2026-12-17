/** Pure helpers for Discovery client-side refinement.
 * These never decide eligibility. The server RPC already returns only
 * profiles the member is allowed to see. These helpers only further
 * narrow that already-safe list for the current filter panel.
 */

export type DiscoveryCandidate = {
  candidate_id: string;
  display_name: string;
  age: number;
  country: string;
  city: string | null;
  bio: string | null;
  interests: string[] | null;
  relationship_intention: string | null;
  compatibility_score: number;
  compatibility_reasons: string[] | null;
};

export type DiscoveryFilters = {
  ageMin: number;
  ageMax: number;
  country: string;
  intention: string;
  interest: string;
};

export const DEFAULT_DISCOVERY_FILTERS: DiscoveryFilters = {
  ageMin: 18,
  ageMax: 99,
  country: "",
  intention: "",
  interest: "",
};

const INTENTION_OPTIONS = [
  "Long-term relationship",
  "Serious relationship",
  "Marriage-minded",
  "Life partner",
  "Friendship first",
  "Casual dating",
] as const;

export function intentionOptions() {
  return INTENTION_OPTIONS;
}

function normalize(value: string) {
  return value.trim().toLowerCase();
}

export function applyDiscoveryFilters(
  candidates: DiscoveryCandidate[],
  filters: DiscoveryFilters,
): DiscoveryCandidate[] {
  const country = normalize(filters.country);
  const intention = normalize(filters.intention);
  const interest = normalize(filters.interest);

  return candidates.filter((candidate) => {
    if (candidate.age < filters.ageMin || candidate.age > filters.ageMax) return false;
    if (country && !normalize(candidate.country).includes(country)) return false;
    if (intention && normalize(candidate.relationship_intention ?? "") !== intention) return false;
    if (interest) {
      const hit = (candidate.interests ?? []).some((item) => normalize(item).includes(interest));
      if (!hit) return false;
    }
    return true;
  });
}

/** Human reasons only. Never invents a scientific claim. */
export function explainCompatibility(candidate: DiscoveryCandidate): string[] {
  const reasons = (candidate.compatibility_reasons ?? []).filter(Boolean);
  if (reasons.length) return reasons;
  const fallback: string[] = [];
  if (candidate.relationship_intention) {
    fallback.push(`They are looking for ${candidate.relationship_intention.toLowerCase()}.`);
  }
  if ((candidate.interests ?? []).length) {
    fallback.push("You can compare interests on their profile.");
  }
  return fallback;
}

export function filterSummary(filters: DiscoveryFilters): string {
  const parts: string[] = [`${filters.ageMin}–${filters.ageMax}`];
  if (filters.country.trim()) parts.push(filters.country.trim());
  if (filters.intention) parts.push(filters.intention);
  if (filters.interest.trim()) parts.push(`interest: ${filters.interest.trim()}`);
  return parts.join(" · ");
}
