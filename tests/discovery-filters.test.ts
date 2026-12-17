import { test } from "node:test";
import assert from "node:assert/strict";
import {
  applyDiscoveryFilters,
  decideSwipe,
  DEFAULT_DISCOVERY_FILTERS,
  explainCompatibility,
  filterSummary,
  filtersAreReversed,
  normalizeDiscoveryFilters,
  SWIPE_THRESHOLD_PX,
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
