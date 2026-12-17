import { test } from "node:test";
import assert from "node:assert/strict";
import {
  applyDiscoveryFilters,
  DEFAULT_DISCOVERY_FILTERS,
  explainCompatibility,
  filterSummary,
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

test("keeps candidates inside the age range and matching intention", () => {
  const result = applyDiscoveryFilters([sample], { ...DEFAULT_DISCOVERY_FILTERS, ageMin: 25, ageMax: 32, intention: "Serious relationship" });
  assert.equal(result.length, 1);
});

test("drops candidates outside age or country filters", () => {
  const result = applyDiscoveryFilters([sample], { ...DEFAULT_DISCOVERY_FILTERS, ageMax: 25, country: "France" });
  assert.equal(result.length, 0);
});

test("matches a shared interest case-insensitively", () => {
  const result = applyDiscoveryFilters([sample], { ...DEFAULT_DISCOVERY_FILTERS, interest: "Travel" });
  assert.equal(result.length, 1);
});

test("uses server reasons and never invents a percentage claim", () => {
  const reasons = explainCompatibility(sample);
  assert.deepEqual(reasons, ["You share 2 interests."]);
  const summary = filterSummary({ ...DEFAULT_DISCOVERY_FILTERS, country: "Kenya" });
  assert.match(summary, /Kenya/);
  assert.doesNotMatch(reasons.join(" "), /scientific|guaranteed|percent/i);
});
