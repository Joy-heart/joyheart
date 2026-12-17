import assert from "node:assert/strict";
import test from "node:test";
import { describeProfileSaveError, saveMemberProfile, type EditableProfileFields } from "../app/lib/profile/profile-save.ts";
import { completionChecklist, compatibilityComplete, countPhotos, nextProfileStep } from "../app/lib/profile/completion.ts";
import { discoveryEmptyCopy } from "../app/lib/discovery/empty-state.ts";
import { applyDiscoveryFilters, DEFAULT_DISCOVERY_FILTERS, type DiscoveryCandidate } from "../app/lib/discovery/filters.ts";
import { canDiscoverPair, mutualLikeCreatesMatch, type MemberFixture, type PairContext } from "../app/lib/discovery/matching-rules.ts";
import { isCountryCode, countryMatches, ISO_COUNTRIES } from "../app/lib/locations/countries.ts";
import { regionsForCountry, validateRegion } from "../app/lib/locations/regions.ts";
import { isAllowedPhotoMime, photoIsPubliclyVisible, photoStatusLabel } from "../app/lib/photos/photo-status.ts";

const userId = "11111111-1111-4111-8111-111111111111";
const fields: EditableProfileFields = {
  display_name: "Amina",
  country: "KE",
  region: "Kisii",
  city: "Kisii",
  bio: "Hello",
  gender: "Woman",
  seeking: "Men",
  relationship_intention: "Serious relationship",
  interests: ["Travel"],
};

type Recorded = { op: string; body: string };

function client(options: {
  existing: boolean;
  insertError?: { code?: string; message: string } | null;
  updateErrors?: Array<{ code?: string; message: string } | null>;
  requests: Recorded[];
}) {
  let updates = 0;
  return {
    from() {
      return {
        select() {
          return {
            eq() {
              return {
                maybeSingle: async () => ({ data: options.existing ? { user_id: userId } : null, error: null }),
              };
            },
          };
        },
        update(payload: unknown) {
          return {
            eq() {
              options.requests.push({ op: "update", body: JSON.stringify(payload) });
              const error = options.updateErrors?.[updates] ?? null;
              updates += 1;
              return Promise.resolve({ error });
            },
          };
        },
        insert(payload: unknown) {
          options.requests.push({ op: "insert", body: JSON.stringify(payload) });
          return Promise.resolve({ error: options.insertError ?? null });
        },
      };
    },
  } as unknown as Parameters<typeof saveMemberProfile>[0];
}

test("first profile insert does not send age and reports a new profile", async () => {
  const requests: Recorded[] = [];
  const result = await saveMemberProfile(client({ existing: false, requests }), userId, fields);
  assert.equal(result.hadProfile, false);
  assert.equal(result.recoveredDuplicate, false);
  assert.equal(requests[0]?.op, "insert");
  assert.match(requests[0]?.body ?? "", /"user_id":"11111111-1111-4111-8111-111111111111"/);
  assert.doesNotMatch(requests[0]?.body ?? "", /"age"/);
  assert.doesNotMatch(requests[0]?.body ?? "", /publication_status/);
});

test("existing profile updates without user_id", async () => {
  const requests: Recorded[] = [];
  const result = await saveMemberProfile(client({ existing: true, requests }), userId, fields);
  assert.equal(result.hadProfile, true);
  assert.equal(requests[0]?.op, "update");
  assert.doesNotMatch(requests[0]?.body ?? "", /user_id/);
});

test("duplicate insert is retried as an update", async () => {
  const requests: Recorded[] = [];
  const result = await saveMemberProfile(client({
    existing: false,
    insertError: { code: "23505", message: "duplicate key value violates unique constraint profiles_pkey" },
    requests,
  }), userId, fields);
  assert.equal(result.recoveredDuplicate, true);
  assert.equal(result.hadProfile, true);
  assert.deepEqual(requests.map((item) => item.op), ["insert", "update"]);
});

test("missing region column is retried without region", async () => {
  const requests: Recorded[] = [];
  const result = await saveMemberProfile(client({
    existing: true,
    updateErrors: [{ message: 'column "region" of relation "profiles" does not exist' }, null],
    requests,
  }), userId, fields);
  assert.equal(result.regionStored, false);
  assert.equal(requests.length, 2);
  assert.doesNotMatch(requests[1]?.body ?? "", /region/);
});

test("permission, birth date and network failures stay understandable", () => {
  assert.match(describeProfileSaveError(new Error("permission denied for table profiles")), /permission/i);
  assert.match(describeProfileSaveError(new Error("JOYHEART_PRIVATE_BIRTH_DATE_REQUIRED")), /date of birth/i);
  assert.match(describeProfileSaveError(new Error("Failed to fetch")), /interrupted/i);
});

test("next step stays on the profile until photos, compatibility and review are done", () => {
  const base = {
    detailsSaved: true,
    publicationStatus: "draft" as const,
    photos: countPhotos([]),
    answeredQuestionKeys: [],
    discoveryLaunchOpen: false,
  };
  assert.equal(nextProfileStep({ ...base, detailsSaved: false }).id, "save-details");
  assert.equal(nextProfileStep(base).id, "upload-photo");
  assert.equal(nextProfileStep({ ...base, photos: countPhotos(["pending"]) }).id, "compatibility");
  assert.equal(nextProfileStep({
    ...base,
    photos: countPhotos(["pending"]),
    answeredQuestionKeys: ["communication", "weekend", "conflict", "values", "affection", "pace"],
  }).id, "submit-review");
  assert.equal(nextProfileStep({
    ...base,
    publicationStatus: "pending_review",
    photos: countPhotos(["pending"]),
    answeredQuestionKeys: ["communication", "weekend", "conflict", "values", "affection", "pace"],
  }).id, "awaiting-publication");
  assert.equal(compatibilityComplete(["communication"]), false);
});

test("published members without an approved photo are not sent into discovery as eligible", () => {
  const step = nextProfileStep({
    detailsSaved: true,
    publicationStatus: "published",
    photos: countPhotos(["pending"]),
    answeredQuestionKeys: ["communication", "weekend", "conflict", "values", "affection", "pace"],
    discoveryLaunchOpen: true,
  });
  assert.equal(step.id, "awaiting-photo-review");
  const checklist = completionChecklist({
    detailsSaved: true,
    publicationStatus: "published",
    photos: countPhotos(["pending"]),
    answeredQuestionKeys: ["communication", "weekend", "conflict", "values", "affection", "pace"],
    discoveryLaunchOpen: true,
  });
  assert.equal(checklist.find((item) => item.id === "eligible")?.done, false);
});

test("photo status labels do not treat pending or rejected as public", () => {
  assert.equal(isAllowedPhotoMime("image/jpeg"), true);
  assert.equal(isAllowedPhotoMime("image/gif"), false);
  assert.equal(photoStatusLabel("pending"), "Waiting for review");
  assert.equal(photoStatusLabel("rejected"), "Not approved");
  assert.equal(photoIsPubliclyVisible("pending"), false);
  assert.equal(photoIsPubliclyVisible("approved"), true);
});

test("empty discovery copy does not blame launch when the profile is incomplete", () => {
  const closed = discoveryEmptyCopy({
    loadedCount: 0,
    visibleCount: 0,
    launchOpen: false,
    detailsSaved: false,
    publicationStatus: null,
    photos: countPhotos([]),
  });
  assert.match(closed.body, /not a launch delay/i);
  const gate = discoveryEmptyCopy({
    loadedCount: 0,
    visibleCount: 0,
    launchOpen: false,
    detailsSaved: true,
    publicationStatus: "published",
    photos: countPhotos(["approved"]),
  });
  assert.match(gate.title, /not open yet/i);
  const filters = discoveryEmptyCopy({
    loadedCount: 3,
    visibleCount: 0,
    launchOpen: true,
    detailsSaved: true,
    publicationStatus: "published",
    photos: countPhotos(["approved"]),
  });
  assert.match(filters.title, /filters/i);
});

function member(overrides: Partial<MemberFixture> = {}): MemberFixture {
  return {
    id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
    emailConfirmed: true,
    age: 29,
    published: true,
    approvedPhoto: true,
    gender: "Woman",
    seeking: "Men",
    country: "KE",
    region: "Nairobi",
    city: "Nairobi",
    intention: "Serious relationship",
    discoveryEnabled: true,
    ageMin: 18,
    ageMax: 99,
    preferredCountries: [],
    preferredIntentions: [],
    ...overrides,
  };
}

const open: PairContext = { launchOpen: true, blocks: [], likes: [], passes: [] };

test("two eligible accounts can discover each other worldwide, and safety rules still hide others", () => {
  const a = member();
  const b = member({
    id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
    gender: "Man",
    seeking: "Women",
    country: "US",
    region: "California",
    city: "Los Angeles",
  });
  assert.equal(canDiscoverPair(a, b, open), true);
  assert.equal(canDiscoverPair(b, a, open), true);
  assert.equal(canDiscoverPair(a, b, { ...open, launchOpen: false }), false);
  assert.equal(canDiscoverPair(a, member({ id: b.id, published: false }), open), false);
  assert.equal(canDiscoverPair(a, member({ id: b.id, approvedPhoto: false }), open), false);
  assert.equal(canDiscoverPair(a, member({ id: b.id, age: 17 }), open), false);
  assert.equal(canDiscoverPair(a, member({ id: b.id, seeking: "Men" }), open), false);
  assert.equal(canDiscoverPair(a, b, { ...open, blocks: [[a.id, b.id]] }), false);
  assert.equal(canDiscoverPair(a, member({ id: b.id, preferredCountries: ["GB"] }), open), false);
  assert.equal(mutualLikeCreatesMatch(a, b, open, true, true), true);
  assert.equal(mutualLikeCreatesMatch(a, b, open, true, false), false);
  assert.equal(mutualLikeCreatesMatch(a, member({ id: b.id, age: 17 }), open, true, true), false);
});

test("location catalogue covers the world and the requested hierarchy examples", () => {
  assert.ok(ISO_COUNTRIES.length >= 240);
  assert.equal(isCountryCode("KE"), true);
  assert.equal(isCountryCode("ZZ"), false);
  assert.equal(countryMatches("KE", ""), true);
  assert.equal(countryMatches("KE", "Kenya"), true);
  assert.equal(countryMatches("US", "France"), false);
  assert.ok(regionsForCountry("KE").includes("Kisii"));
  assert.ok(regionsForCountry("KE").includes("Nairobi"));
  assert.ok(regionsForCountry("US").includes("California"));
  assert.ok(regionsForCountry("GB").includes("England"));
  assert.ok(regionsForCountry("AU").includes("New South Wales"));
  assert.ok(regionsForCountry("CA").includes("Ontario"));
  assert.equal(regionsForCountry("FR").length, 0);
  assert.deepEqual(validateRegion("KE", "Kisii"), { ok: true, value: "Kisii" });
  assert.deepEqual(validateRegion("KE", ""), { ok: true, value: null });
  assert.equal(validateRegion("KE", "Not A County").ok, false);
  assert.equal(validateRegion("FR", "Île-de-France").ok, true);
  assert.equal(validateRegion("KE", "x".repeat(81)).ok, false);
});

test("client location filters narrow only, and an empty country filter is worldwide", () => {
  const amina: DiscoveryCandidate = {
    candidate_id: "1",
    display_name: "Amina",
    age: 29,
    country: "KE",
    region: "Kisii",
    city: "Kisii",
    bio: "",
    interests: [],
    relationship_intention: "Serious relationship",
    compatibility_score: 10,
    compatibility_reasons: [],
  };
  const leo: DiscoveryCandidate = { ...amina, candidate_id: "2", display_name: "Leo", country: "US", region: "California", city: "Los Angeles" };
  assert.equal(applyDiscoveryFilters([amina, leo], DEFAULT_DISCOVERY_FILTERS).length, 2);
  assert.equal(applyDiscoveryFilters([amina, leo], { ...DEFAULT_DISCOVERY_FILTERS, country: "Kenya" }).length, 1);
  assert.equal(applyDiscoveryFilters([amina, leo], { ...DEFAULT_DISCOVERY_FILTERS, region: "California" }).length, 1);
  assert.equal(applyDiscoveryFilters([amina, leo], { ...DEFAULT_DISCOVERY_FILTERS, city: "Kisii" }).length, 1);
});
