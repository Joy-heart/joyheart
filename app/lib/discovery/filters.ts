import { countryMatches } from "../locations/countries.ts";
import { regionMatches } from "../locations/regions.ts";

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
  region?: string | null;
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
  region: string;
  city: string;
  intention: string;
  interest: string;
};

export const DEFAULT_DISCOVERY_FILTERS: DiscoveryFilters = {
  ageMin: 18,
  ageMax: 99,
  country: "",
  region: "",
  city: "",
  intention: "",
  interest: "",
};

export const MIN_DISCOVERY_AGE = 18;
export const MAX_DISCOVERY_AGE = 120;
export const SWIPE_THRESHOLD_PX = 88;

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

function normalize(value: unknown) {
  return String(value ?? "").trim().toLowerCase();
}

function boundedAge(value: unknown, fallback: number) {
  const number = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(number)) return fallback;
  return Math.min(MAX_DISCOVERY_AGE, Math.max(MIN_DISCOVERY_AGE, Math.round(number)));
}

/** Coerce bad input so the panel cannot crash or widen server eligibility. */
export function normalizeDiscoveryFilters(filters: Partial<DiscoveryFilters> | null | undefined): DiscoveryFilters {
  return {
    ageMin: boundedAge(filters?.ageMin, DEFAULT_DISCOVERY_FILTERS.ageMin),
    ageMax: boundedAge(filters?.ageMax, DEFAULT_DISCOVERY_FILTERS.ageMax),
    country: String(filters?.country ?? ""),
    region: String(filters?.region ?? ""),
    city: String(filters?.city ?? ""),
    intention: String(filters?.intention ?? ""),
    interest: String(filters?.interest ?? ""),
  };
}

/** Keep what the member is typing. Do not clamp until they apply or leave the field. */
export function typeAgeDraft(current: string, incoming: string) {
  if (incoming === "") return "";
  if (!/^\d{1,3}$/.test(incoming)) return current;
  return incoming;
}

export type AgeFieldResult =
  | { ok: true; value: number }
  | { ok: false; reason: "empty" | "invalid" | "below-minimum" | "above-maximum" };

export function readAgeField(text: string): AgeFieldResult {
  const trimmed = text.trim();
  if (trimmed === "") return { ok: false, reason: "empty" };
  if (!/^\d{1,3}$/.test(trimmed)) return { ok: false, reason: "invalid" };
  const value = Number(trimmed);
  if (value < MIN_DISCOVERY_AGE) return { ok: false, reason: "below-minimum" };
  if (value > MAX_DISCOVERY_AGE) return { ok: false, reason: "above-maximum" };
  return { ok: true, value };
}

/** Location filters run before the result cap.
 * Filtering the already-limited page can hide an eligible person who ranked just outside it.
 */
export function discoveryPageAfterLocation<T extends DiscoveryCandidate>(
  ranked: T[] | null | undefined,
  filters: Pick<DiscoveryFilters, "country" | "region" | "city"> | null | undefined,
  limit = 20,
): T[] {
  const safeLimit = Math.min(30, Math.max(1, Math.trunc(Number(limit)) || 20));
  const located = applyDiscoveryFilters(ranked, {
    ...DEFAULT_DISCOVERY_FILTERS,
    country: filters?.country ?? "",
    region: filters?.region ?? "",
    city: filters?.city ?? "",
  });
  return located.slice(0, safeLimit);
}
export function commitAgeDraft(minText: string, maxText: string, current: DiscoveryFilters) {
  const min = readAgeField(minText);
  const max = readAgeField(maxText);
  if (!min.ok || !max.ok) {
    return {
      filters: current,
      applied: false,
      reversed: current.ageMin > current.ageMax,
      message: "Enter whole ages from 18 to 120. Your previous range is still in use.",
    };
  }
  const reversed = min.value > max.value;
  return {
    filters: { ...current, ageMin: min.value, ageMax: max.value },
    applied: true,
    reversed,
    message: reversed ? "That age range has no overlap, so nobody is shown." : null,
  };
}

export function filtersAreReversed(filters: DiscoveryFilters) {
  return filters.ageMin > filters.ageMax;
}

export function applyDiscoveryFilters(
  candidates: DiscoveryCandidate[] | null | undefined,
  filters: DiscoveryFilters | null | undefined,
): DiscoveryCandidate[] {
  const list = Array.isArray(candidates) ? candidates : [];
  const safe = normalizeDiscoveryFilters(filters);
  if (safe.ageMin > safe.ageMax) return [];

  const country = safe.country;
  const region = safe.region;
  const city = normalize(safe.city);
  const intention = normalize(safe.intention);
  const interest = normalize(safe.interest);
  const regionKnown = list.some((candidate) => candidate && Object.prototype.hasOwnProperty.call(candidate, "region"));

  return list.filter((candidate) => {
    if (!candidate || typeof candidate.candidate_id !== "string" || !candidate.candidate_id) return false;
    const age = Number(candidate.age);
    if (!Number.isFinite(age) || age < safe.ageMin || age > safe.ageMax) return false;
    if (!countryMatches(candidate.country, country)) return false;
    if (regionKnown && !regionMatches(candidate.region, region)) return false;
    if (city && !normalize(candidate.city).includes(city)) return false;
    if (intention && normalize(candidate.relationship_intention) !== intention) return false;
    if (interest) {
      const interests = Array.isArray(candidate.interests) ? candidate.interests : [];
      const hit = interests.some((item) => typeof item === "string" && normalize(item).includes(interest));
      if (!hit) return false;
    }
    return true;
  });
}

/** Human reasons only. Never invents a scientific claim. */
export function explainCompatibility(candidate: DiscoveryCandidate | null | undefined): string[] {
  if (!candidate) return [];
  const reasons = (candidate.compatibility_reasons ?? []).filter((reason): reason is string => typeof reason === "string" && reason.length > 0);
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
  const safe = normalizeDiscoveryFilters(filters);
  const parts: string[] = [`${safe.ageMin}–${safe.ageMax}`];
  if (filtersAreReversed(safe)) parts.push("no overlap");
  if (safe.country.trim()) parts.push(safe.country.trim());
  if (safe.region.trim()) parts.push(safe.region.trim());
  if (safe.city.trim()) parts.push(safe.city.trim());
  if (safe.intention) parts.push(safe.intention);
  if (safe.interest.trim()) parts.push(`interest: ${safe.interest.trim()}`);
  return parts.join(" · ");
}

/** Button-equivalent swipe decision. Small or non-finite movement does nothing. */
export function decideSwipe(deltaX: number, threshold = SWIPE_THRESHOLD_PX): "like" | "pass" | null {
  if (!Number.isFinite(deltaX) || !Number.isFinite(threshold) || threshold <= 0) return null;
  if (deltaX >= threshold) return "like";
  if (deltaX <= -threshold) return "pass";
  return null;
}
