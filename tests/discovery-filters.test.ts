import { test } from "node:test";
import assert from "node:assert/strict";
import {
  applyDiscoveryFilters,
  commitAgeDraft,
  decideSwipe,
  DEFAULT_DISCOVERY_FILTERS,
  discoveryPageAfterLocation,
  explainCompatibility,
  filterSummary,
  filtersAreReversed,
  normalizeDiscoveryFilters,
  readAgeField,
  SWIPE_THRESHOLD_PX,
  typeAgeDraft,
  type DiscoveryCandidate,
} from "../app/lib/discovery/filters.ts";

const sample: DiscoveryCandidate = {
  candidate_id: "11111111-1111-1111-1111-111111111111",
  display_name: "Amina",
  age: 29,
  country: "Kenya",
  city: "Nairobi",
  bio: "Curious and kind.",
  interests: ["travel", "cooking"],
  relationship_intention: "Serious relationship",
  compatibility_score: 62,
  compatibility_reasons: ["You share 2 interests."],
};

const younger: DiscoveryCandidate = { ...sample, candidate_id: "22222222-2222-2222-2222-222222222222", display_name: "Leah", age: 18, country: "France" };
const older: DiscoveryCandidate = { ...sample, candidate_id: "33333333-3333-3333-3333-333333333333", display_name: "Noor", age: 99 };

test("keeps candidates inside the age range and matching intention", () => {
  const result = applyDiscoveryFilters([sample], { ...DEFAULT_DISCOVERY_FILTERS, ageMin: 25, ageMax: 32, intention: "Serious relationship" });
  assert.equal(result.length, 1);
});

test("includes exact minimum and maximum ages", () => {
  const result = applyDiscoveryFilters([younger, sample, older], { ...DEFAULT_DISCOVERY_FILTERS, ageMin: 18, ageMax: 99 });
  assert.deepEqual(result.map((item) => item.age), [18, 29, 99]);
  const onlyEdge = applyDiscoveryFilters([younger, sample, older], { ...DEFAULT_DISCOVERY_FILTERS, ageMin: 18, ageMax: 18 });
  assert.deepEqual(onlyEdge.map((item) => item.display_name), ["Leah"]);
});

test("drops candidates outside age or country filters", () => {
  const result = applyDiscoveryFilters([sample], { ...DEFAULT_DISCOVERY_FILTERS, ageMax: 25, country: "France" });
  assert.equal(result.length, 0);
});

test("reversed age range returns nobody and does not throw", () => {
  const filters = { ...DEFAULT_DISCOVERY_FILTERS, ageMin: 40, ageMax: 22 };
  assert.equal(filtersAreReversed(normalizeDiscoveryFilters(filters)), true);
  assert.deepEqual(applyDiscoveryFilters([sample, younger], filters), []);
});

test("matches a shared interest case-insensitively", () => {
  const result = applyDiscoveryFilters([sample], { ...DEFAULT_DISCOVERY_FILTERS, interest: "Travel" });
  assert.equal(result.length, 1);
});

test("missing and null candidate fields do not crash", () => {
  const broken = {
    candidate_id: "44444444-4444-4444-4444-444444444444",
    display_name: "Sam",
    age: null,
    country: null,
    city: null,
    bio: null,
    interests: null,
    relationship_intention: null,
    compatibility_score: null,
    compatibility_reasons: null,
  } as unknown as DiscoveryCandidate;
  const nameless = { ...sample, candidate_id: "" };
  assert.doesNotThrow(() => applyDiscoveryFilters([broken, nameless, null as unknown as DiscoveryCandidate], DEFAULT_DISCOVERY_FILTERS));
  assert.deepEqual(applyDiscoveryFilters([broken, nameless], DEFAULT_DISCOVERY_FILTERS), []);
  assert.deepEqual(explainCompatibility(broken), []);
  assert.deepEqual(explainCompatibility(null), []);
});

test("null country still matches when no country filter is set", () => {
  const person = { ...sample, country: null as unknown as string };
  const result = applyDiscoveryFilters([person], DEFAULT_DISCOVERY_FILTERS);
  assert.equal(result.length, 1);
  assert.equal(applyDiscoveryFilters([person], { ...DEFAULT_DISCOVERY_FILTERS, country: "Kenya" }).length, 0);
});

test("invalid filter values are clamped and do not exclude everyone by accident", () => {
  const filters = { ageMin: Number.NaN, ageMax: Number.POSITIVE_INFINITY, country: null, intention: undefined, interest: "" } as unknown as typeof DEFAULT_DISCOVERY_FILTERS;
  const safe = normalizeDiscoveryFilters(filters);
  assert.equal(safe.ageMin, 18);
  assert.equal(safe.ageMax, 99);
  assert.equal(normalizeDiscoveryFilters({ ...DEFAULT_DISCOVERY_FILTERS, ageMax: 150 }).ageMax, 120);
  assert.equal(normalizeDiscoveryFilters({ ...DEFAULT_DISCOVERY_FILTERS, ageMin: 2 }).ageMin, 18);
  assert.equal(applyDiscoveryFilters([sample], filters).length, 1);
  assert.equal(applyDiscoveryFilters(null, filters).length, 0);
  assert.doesNotThrow(() => applyDiscoveryFilters([sample], { ...DEFAULT_DISCOVERY_FILTERS, interest: "not-a-real-interest" }));
  assert.equal(applyDiscoveryFilters([sample], { ...DEFAULT_DISCOVERY_FILTERS, interest: "not-a-real-interest" }).length, 0);
});

test("changing filters then resetting restores the full loaded list", () => {
  const narrowed = applyDiscoveryFilters([sample, younger], { ...DEFAULT_DISCOVERY_FILTERS, country: "France" });
  assert.equal(narrowed.length, 1);
  const reset = applyDiscoveryFilters([sample, younger], DEFAULT_DISCOVERY_FILTERS);
  assert.equal(reset.length, 2);
  assert.match(filterSummary({ ...DEFAULT_DISCOVERY_FILTERS, country: "Kenya" }), /Kenya/);
});

test("uses server reasons and never invents a percentage claim", () => {
  const reasons = explainCompatibility(sample);
  assert.deepEqual(reasons, ["You share 2 interests."]);
  assert.doesNotMatch(reasons.join(" "), /scientific|guaranteed|percent/i);
});

test("swipe decisions match the button threshold and ignore tiny or invalid movement", () => {
  assert.equal(decideSwipe(SWIPE_THRESHOLD_PX), "like");
  assert.equal(decideSwipe(-SWIPE_THRESHOLD_PX), "pass");
  assert.equal(decideSwipe(SWIPE_THRESHOLD_PX - 1), null);
  assert.equal(decideSwipe(Number.NaN), null);
  assert.equal(decideSwipe(200, 0), null);
});

test("typing a two-digit age keeps each digit until the field is committed", () => {
  const first = typeAgeDraft("", "2");
  const second = typeAgeDraft(first, "25");
  assert.equal(second, "25");
  assert.equal(typeAgeDraft(second, "25a"), "25");
  assert.equal(typeAgeDraft(second, ""), "");
  const pending = commitAgeDraft("2", "99", DEFAULT_DISCOVERY_FILTERS);
  assert.equal(pending.applied, false);
  assert.equal(pending.filters.ageMin, 18);
  const committed = commitAgeDraft("25", "40", DEFAULT_DISCOVERY_FILTERS);
  assert.equal(committed.applied, true);
  assert.equal(committed.filters.ageMin, 25);
  assert.equal(committed.filters.ageMax, 40);
});

test("age commit enforces 18 and 120, and rejects empty or invalid text without changing the range", () => {
  assert.equal(readAgeField("18").ok && readAgeField("18").value, 18);
  assert.equal(readAgeField("120").ok && readAgeField("120").value, 120);
  assert.equal(readAgeField("").reason, "empty");
  assert.equal(readAgeField("21abc").reason, "invalid");
  assert.equal(readAgeField("17").reason, "below-minimum");
  assert.equal(readAgeField("121").reason, "above-maximum");
  const kept = commitAgeDraft("", "nope", { ...DEFAULT_DISCOVERY_FILTERS, ageMin: 30, ageMax: 45 });
  assert.equal(kept.applied, false);
  assert.deepEqual(kept.filters, { ...DEFAULT_DISCOVERY_FILTERS, ageMin: 30, ageMax: 45 });
});

test("a reversed age range applies but shows nobody", () => {
  const reversed = commitAgeDraft("40", "22", DEFAULT_DISCOVERY_FILTERS);
  assert.equal(reversed.applied, true);
  assert.equal(reversed.reversed, true);
  assert.equal(filtersAreReversed(reversed.filters), true);
  assert.deepEqual(applyDiscoveryFilters([sample, younger], reversed.filters), []);
  const reset = applyDiscoveryFilters([sample, younger], DEFAULT_DISCOVERY_FILTERS);
  assert.equal(reset.length, 2);
});

test("location filters are applied before the 20-candidate cap", () => {
  const ranked: DiscoveryCandidate[] = Array.from({ length: 24 }, (_, index) => ({
    ...sample,
    candidate_id: `00000000-0000-4000-8000-${String(index).padStart(12, "0")}`,
    display_name: index === 23 ? "Amina" : `Person ${index}`,
    country: index === 23 ? "KE" : "US",
    region: index === 23 ? "Kisii" : "California",
    city: index === 23 ? "Kisii" : "Los Angeles",
  }));
  const firstPage = ranked.slice(0, 20);
  assert.equal(applyDiscoveryFilters(firstPage, { ...DEFAULT_DISCOVERY_FILTERS, country: "Kenya" }).length, 0);
  const served = discoveryPageAfterLocation(ranked, { country: "Kenya", region: "Kisii", city: "" }, 20);
  assert.equal(served.length, 1);
  assert.equal(served[0]?.display_name, "Amina");
  assert.equal(discoveryPageAfterLocation(ranked, { country: "", region: "", city: "" }, 20).length, 20);
  assert.equal(discoveryPageAfterLocation(ranked, { country: "UG", region: "", city: "" }, 20).length, 0);
});

