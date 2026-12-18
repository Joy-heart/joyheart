import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import { describeProfileSaveError, describeReviewSubmitError, profileDetailsSavedNotice, saveMemberProfile, type EditableProfileFields } from "../app/lib/profile/profile-save.ts";
import { completionChecklist, compatibilityComplete, countPhotos, nextProfileStep, onboardingDestination } from "../app/lib/profile/completion.ts";
import { discoveryEmptyCopy } from "../app/lib/discovery/empty-state.ts";
import { applyDiscoveryFilters, DEFAULT_DISCOVERY_FILTERS, type DiscoveryCandidate } from "../app/lib/discovery/filters.ts";
import { canDiscoverPair, memberEligible, mutualLikeCreatesMatch, type MemberFixture, type PairContext } from "../app/lib/discovery/matching-rules.ts";
import { interpretOwnDiscoveryQueries } from "../app/lib/discovery/own-completion.ts";
import { reviewSubmissionDecision } from "../app/lib/profile/review-submission.ts";
import { readOwnAnswerKeys, allCompatibilityQuestionsAnswered } from "../app/lib/profile/own-answers.ts";
import { isCountryCode, countryMatches, countryCodeFromInput, countriesReferToSamePlace, displayCountryPreference, normalizeCountryPreferences, ISO_COUNTRIES } from "../app/lib/locations/countries.ts";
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
  assert.match(describeProfileSaveError({ message: "permission denied for table profiles" }), /permission/i);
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

test("onboarding moves only to the next unfinished step and leaves a complete profile in place", () => {
  const base = {
    detailsSaved: true,
    publicationStatus: "draft" as const,
    photos: countPhotos([]),
    answeredQuestionKeys: [],
    discoveryLaunchOpen: false,
  };
  assert.equal(onboardingDestination(nextProfileStep(base)), "#profile-photos");
  assert.equal(onboardingDestination(nextProfileStep({
    ...base,
    photos: countPhotos(["pending"]),
  })), "#profile-compatibility");
  assert.equal(onboardingDestination(nextProfileStep({
    ...base,
    photos: countPhotos(["pending"]),
    answeredQuestionKeys: ["communication", "weekend", "conflict", "values", "affection", "pace"],
  })), "#profile-review");
  assert.equal(onboardingDestination(nextProfileStep({
    ...base,
    answeredQuestionKeys: ["communication", "weekend", "conflict", "values", "affection", "pace"],
  })), "#profile-photos");
  const complete = nextProfileStep({
    detailsSaved: true,
    publicationStatus: "published",
    photos: countPhotos(["approved"]),
    answeredQuestionKeys: ["communication", "weekend", "conflict", "values", "affection", "pace"],
    discoveryLaunchOpen: true,
  });
  assert.equal(complete.id, "discover");
  assert.equal(onboardingDestination(complete), null);
  assert.equal(onboardingDestination(nextProfileStep({
    ...base,
    publicationStatus: "pending_review",
    photos: countPhotos(["approved"]),
    answeredQuestionKeys: ["communication", "weekend", "conflict", "values", "affection", "pace"],
  })), null);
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
  const rejected = nextProfileStep({
    detailsSaved: true,
    publicationStatus: "published",
    photos: countPhotos(["rejected"]),
    answeredQuestionKeys: ["communication", "weekend", "conflict", "values", "affection", "pace"],
    discoveryLaunchOpen: true,
  });
  assert.equal(rejected.id, "upload-photo");
  assert.match(rejected.message, /not approved/i);
  assert.doesNotMatch(rejected.message, /eligible/i);
  assert.equal(completionChecklist({
    detailsSaved: true,
    publicationStatus: "published",
    photos: countPhotos(["rejected"]),
    answeredQuestionKeys: ["communication", "weekend", "conflict", "values", "affection", "pace"],
    discoveryLaunchOpen: true,
  }).find((item) => item.id === "eligible")?.done, false);
  assert.equal(nextProfileStep({
    detailsSaved: true,
    publicationStatus: "published",
    photos: countPhotos(["approved"]),
    answeredQuestionKeys: ["communication", "weekend", "conflict", "values", "affection", "pace"],
    discoveryLaunchOpen: null,
  }).id, "discover-unknown");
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
    completionKnown: true,
    compatibilityDone: false,
  });
  assert.match(closed.body, /not a launch delay/i);
  const gate = discoveryEmptyCopy({
    loadedCount: 0,
    visibleCount: 0,
    launchOpen: false,
    detailsSaved: true,
    publicationStatus: "published",
    photos: countPhotos(["approved"]),
    completionKnown: true,
    compatibilityDone: true,
  });
  assert.match(gate.title, /not open yet/i);
  const filters = discoveryEmptyCopy({
    loadedCount: 3,
    visibleCount: 0,
    launchOpen: true,
    detailsSaved: true,
    publicationStatus: "published",
    photos: countPhotos(["approved"]),
    completionKnown: true,
    compatibilityDone: true,
  });
  assert.match(filters.title, /filters/i);
  const unknown = discoveryEmptyCopy({
    loadedCount: 0,
    visibleCount: 0,
    launchOpen: true,
    detailsSaved: true,
    publicationStatus: "published",
    photos: countPhotos(["approved"]),
    completionKnown: false,
    compatibilityDone: true,
  });
  assert.match(unknown.body, /nothing is treated as approved/i);
  const pending = discoveryEmptyCopy({
    loadedCount: 0,
    visibleCount: 0,
    launchOpen: true,
    detailsSaved: true,
    publicationStatus: "published",
    photos: countPhotos(["pending", "rejected"]),
    completionKnown: true,
    compatibilityDone: true,
  });
  assert.match(pending.body, /not eligible until one is approved/i);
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

const actorId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const otherId = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const answerKeys = ["communication", "weekend", "conflict", "values", "affection", "pace"];

function readySubmission(overrides: Partial<Parameters<typeof reviewSubmissionDecision>[0]> = {}) {
  return reviewSubmissionDecision({
    actorId,
    profileUserId: actorId,
    publicationStatus: "draft",
    displayName: "Amina",
    country: "KE",
    gender: "Woman",
    seeking: "Men",
    relationshipIntention: "Serious relationship",
    age: 29,
    dateOfBirth: "1997-06-01",
    photoStatuses: ["pending"],
    answerKeys,
    today: "2026-12-17",
    emailConfirmed: true,
    accountDeleted: false,
    accountBanned: false,
    ...overrides,
  });
}

test("direct submission without a photo or without compatibility answers fails", () => {
  const noPhoto = readySubmission({ photoStatuses: [] });
  assert.equal(noPhoto.ok, false);
  if (!noPhoto.ok) assert.equal(noPhoto.reason, "missing-photo");
  const rejected = readySubmission({ photoStatuses: ["rejected", "removed"] });
  assert.equal(rejected.ok, false);
  if (!rejected.ok) assert.equal(rejected.reason, "missing-photo");
  const pending = readySubmission({ photoStatuses: ["pending"] });
  assert.equal(pending.ok, true);
  if (pending.ok) assert.equal(pending.status, "pending_review");
  const approved = readySubmission({ photoStatuses: ["approved"] });
  assert.equal(approved.ok, true);
  if (approved.ok) assert.equal(approved.status, "published");
  const missingAnswers = readySubmission({ answerKeys: ["communication"] });
  assert.equal(missingAnswers.ok, false);
  if (!missingAnswers.ok) assert.equal(missingAnswers.reason, "missing-compatibility");
  const unverified = readySubmission({ emailConfirmed: false });
  assert.equal(unverified.ok, false);
  if (!unverified.ok) assert.equal(unverified.reason, "ineligible-account");
  assert.equal(readySubmission({ accountDeleted: true }).ok, false);
  assert.equal(readySubmission({ accountBanned: true }).ok, false);
});

test("an unauthorized member cannot submit another profile, and this path never publishes", () => {
  const other = readySubmission({ actorId: otherId, profileUserId: actorId });
  assert.equal(other.ok, false);
  if (!other.ok) assert.equal(other.reason, "unauthorized");
  const alreadyPublished = readySubmission({ publicationStatus: "published", photoStatuses: ["approved"] });
  assert.equal(alreadyPublished.ok, true);
  if (alreadyPublished.ok) {
    assert.equal(alreadyPublished.status, "published");
    assert.equal(alreadyPublished.changed, false);
  }
  const submitted = readySubmission();
  assert.equal(submitted.ok, true);
  if (submitted.ok) {
    // Default readySubmission has no approved photo → pending_review
    assert.equal(submitted.status, "pending_review");
    assert.equal(submitted.changed, true);
  }
  const autoPublished = readySubmission({ photoStatuses: ["approved"] });
  assert.equal(autoPublished.ok, true);
  if (autoPublished.ok) {
    assert.equal(autoPublished.status, "published");
    assert.equal(autoPublished.changed, true);
  }
  const child = readySubmission({ dateOfBirth: "2015-01-01", age: 11 });
  assert.equal(child.ok, false);
  if (!child.ok) assert.equal(child.reason, "incomplete-profile");
});

test("discovery completion ignores other members and does not invent a complete profile", () => {
  const mixed = interpretOwnDiscoveryQueries({
    memberId: actorId,
    profile: { user_id: actorId },
    profileError: false,
    photos: [
      { user_id: otherId, moderation_status: "approved" },
      { user_id: actorId, moderation_status: "rejected" },
    ],
    photosError: false,
    answers: { user_id: otherId, answers: { communication: "x", weekend: "x", conflict: "x", values: "x", affection: "x", pace: "x" } },
    answersError: false,
    publicationStatus: "published",
    settingsError: false,
    launchOpen: true,
    launchError: false,
  });
  assert.equal(mixed.completionKnown, true);
  assert.equal(mixed.photos.approved, 0);
  assert.equal(mixed.photos.rejected, 1);
  assert.equal(mixed.compatibilityDone, false);
  assert.equal(completionChecklist({
    detailsSaved: mixed.detailsSaved,
    publicationStatus: mixed.publicationStatus,
    photos: mixed.photos,
    answeredQuestionKeys: mixed.answeredQuestionKeys,
    discoveryLaunchOpen: mixed.launchOpen,
  }).find((item) => item.id === "eligible")?.done, false);

  const failed = interpretOwnDiscoveryQueries({
    memberId: actorId,
    profile: { user_id: actorId },
    profileError: false,
    photos: [{ user_id: actorId, moderation_status: "approved" }],
    photosError: true,
    answers: { user_id: actorId, answers: Object.fromEntries(answerKeys.map((key) => [key, "answer"])) },
    answersError: false,
    publicationStatus: "published",
    settingsError: false,
    launchOpen: true,
    launchError: false,
  });
  assert.equal(failed.completionKnown, false);
  assert.equal(failed.photos.approved, 0);
  assert.equal(failed.detailsSaved, false);
});

test("existing matching and blocking rules still hide ineligible pairs", () => {
  const a = member();
  const b = member({ id: otherId, gender: "Man", seeking: "Women" });
  assert.equal(memberEligible(member({ approvedPhoto: false })), false);
  assert.equal(memberEligible(member({ published: false })), false);
  assert.equal(canDiscoverPair(a, b, { ...open, likes: [[a.id, b.id]] }), false);
  assert.equal(canDiscoverPair(a, b, { ...open, passes: [[b.id, a.id]] }), false);
  assert.equal(canDiscoverPair(a, b, { ...open, likes: [[b.id, a.id]] }), true);
  assert.equal(mutualLikeCreatesMatch(a, b, { ...open, blocks: [[b.id, a.id]] }, true, true), false);
  assert.equal(canDiscoverPair(a, { ...b, country: "KE" }, { ...open, }), true);
  assert.equal(canDiscoverPair({ ...a, preferredCountries: ["Kenya"] }, { ...b, country: "KE" }, open), true);
  assert.equal(canDiscoverPair({ ...a, preferredCountries: ["KE"] }, { ...b, country: "Kenya" }, open), true);
  assert.equal(canDiscoverPair({ ...a, country: "UG", preferredCountries: ["Uganda"] }, { ...b, country: "KE", preferredCountries: ["Kenya"] }, open), false);
  assert.equal(canDiscoverPair({ ...a, preferredCountries: [] }, { ...b, country: "UG" }, open), true);
});

test("country preferences store ISO codes and still recognise saved names", () => {
  assert.equal(countryCodeFromInput("Kenya"), "KE");
  assert.equal(countryCodeFromInput("ke"), "KE");
  assert.equal(countryCodeFromInput("Uganda"), "UG");
  assert.equal(countryCodeFromInput("United Kingdom"), "GB");
  assert.equal(countryCodeFromInput("UK"), "GB");
  assert.equal(countryCodeFromInput("United Kingdom of Great Britain and Northern Ireland"), "GB");
  assert.equal(countryCodeFromInput("United States"), "US");
  assert.equal(countryCodeFromInput("USA"), "US");
  assert.equal(countryCodeFromInput("United States of America"), "US");
  assert.equal(countriesReferToSamePlace("United Kingdom", "GB"), true);
  assert.equal(countriesReferToSamePlace("United States", "US"), true);
  assert.equal(countryCodeFromInput("Not a country"), null);
  assert.equal(countriesReferToSamePlace("Kenya", "KE"), true);
  assert.equal(countriesReferToSamePlace("Uganda", "KE"), false);
  assert.equal(displayCountryPreference("KE"), "Kenya");
  assert.equal(displayCountryPreference("Uganda"), "Uganda");
  assert.deepEqual(normalizeCountryPreferences(["Kenya", "UG", "Kenya", "United Kingdom", "United States"]), { ok: true, codes: ["KE", "UG", "GB", "US"] });
  const unknown = normalizeCountryPreferences(["Atlantis"]);
  assert.equal(unknown.ok, false);
  if (!unknown.ok) assert.equal(unknown.unknown, "Atlantis");
  assert.deepEqual(normalizeCountryPreferences([]), { ok: true, codes: [] });
});

test("review migration source keeps submission and discovery restrictions", () => {
  const sql = fs.readFileSync(new URL("../supabase/migrations/20261217220000_joyheart_region_and_profile_review.sql", import.meta.url), "utf8");
  const submit = sql.slice(sql.indexOf("function public.joyheart_submit_profile_for_review"), sql.indexOf("comment on function public.joyheart_submit_profile_for_review"));
  assert.match(submit, /ph\.user_id = v_actor/);
  assert.match(submit, /moderation_status in \('pending', 'approved'\)/);
  assert.match(submit, /communication', 'weekend', 'conflict', 'values', 'affection', 'pace'/);
  assert.match(submit, /date_of_birth <= \(current_date - interval '18 years'\)/);
  assert.match(submit, /set publication_status = 'pending_review'/);
  // Automatic publication is implemented in a later migration.
  assert.match(submit, /joyheart_submit_profile_for_review\(\)/);
  assert.doesNotMatch(submit, /p_user_id/);
  assert.match(sql, /private\.joyheart_can_discover_pair/);
  assert.match(sql, /joyheart_discovery_is_open\(\)/);
  assert.match(sql, /email_confirmed_at is not null/);
  assert.match(sql, /account\.deleted_at is null/);
  assert.match(sql, /banned_until/);
  assert.match(sql, /p_country text default ''/);
  assert.match(sql, /p_region text default ''/);
  assert.match(sql, /p_city text default ''/);
  const located = sql.slice(sql.lastIndexOf("where private.joyheart_can_discover_pair"), sql.lastIndexOf("limit v_limit"));
  assert.match(located, /p_country/);
  assert.match(located, /p_region/);
  assert.match(located, /p_city/);
  assert.match(sql, /joyheart_country_code/);
  assert.doesNotMatch(sql, /^as \$$/m);
  assert.doesNotMatch(sql, /^\$;$/m);
  assert.match(sql, /function private\.joyheart_country_code[\s\S]{0,500}as \$\$/);
  assert.match(sql, /function private\.joyheart_can_discover_pair[\s\S]{0,500}as \$\$/);
  assert.match(sql, /function private\.joyheart_discover_candidates[\s\S]{0,700}as \$\$/);
  assert.match(sql, /when 'united kingdom' then 'GB'/);
  assert.match(sql, /when 'united states' then 'US'/);
  assert.match(sql, /joyheart_country_aliases/);
  assert.match(sql, /'united kingdom', 'GB'/);
  assert.match(sql, /'uk', 'GB'/);
  assert.match(sql, /'united states', 'US'/);
  assert.match(sql, /'usa', 'US'/);
  assert.match(sql, /profile_blocks/);
  assert.match(sql, /action\s*=\s*'pass'/);
  assert.match(sql, /profile_matches/);
  assert.match(sql, /preferred_age_min/);
  assert.match(sql, /joyheart_preference_accepts/);
  assert.match(sql, /unexpected dependents/);
  assert.doesNotMatch(sql, /create or replace function private\.joyheart_is_match_eligible/);
  assert.doesNotMatch(sql, /member_discovery',true|enabled\s*=\s*true|drop policy|disable row level security/i);
  assert.match(sql, /optional broad region/i);
  assert.doesNotMatch(sql, /latitude|longitude|date_of_birth,|storage_path/);
});

const sixAnswers = {
  communication: "A thoughtful conversation",
  weekend: "Quiet time and recharging",
  conflict: "Talk it through calmly",
  values: "Trust and honesty",
  affection: "Words and encouragement",
  pace: "Slow and intentional",
};

test("compatibility answers count only when they belong to the signed-in member", () => {
  const own = readOwnAnswerKeys(actorId, { user_id: actorId, answers: sixAnswers }, false);
  assert.equal(own.status, "complete");
  if (own.status !== "unknown") assert.deepEqual(own.keys, answerKeys);
  const other = readOwnAnswerKeys(actorId, { user_id: otherId, answers: sixAnswers }, false);
  assert.equal(other.status, "unknown");
  const failed = readOwnAnswerKeys(actorId, { user_id: actorId, answers: sixAnswers }, true);
  assert.equal(failed.status, "unknown");
  const signedOut = readOwnAnswerKeys(null, { user_id: actorId, answers: sixAnswers }, false);
  assert.equal(signedOut.status, "unknown");
  const empty = readOwnAnswerKeys(actorId, null, false);
  assert.equal(empty.status, "incomplete");
  assert.equal(allCompatibilityQuestionsAnswered(sixAnswers), true);
  assert.equal(allCompatibilityQuestionsAnswered({ communication: "A thoughtful conversation" }), false);
  assert.equal(completionChecklist({
    detailsSaved: true,
    publicationStatus: "draft",
    photos: countPhotos(["pending"]),
    answeredQuestionKeys: [],
    discoveryLaunchOpen: false,
    compatibilityKnown: false,
  }).find((item) => item.id === "compatibility")?.done, false);
});

test("a successful compatibility save leads to review and does not publish", () => {
  const step = nextProfileStep({
    detailsSaved: true,
    publicationStatus: "draft",
    photos: countPhotos(["pending"]),
    answeredQuestionKeys: answerKeys,
    discoveryLaunchOpen: false,
    compatibilityKnown: true,
    photosKnown: true,
  });
  assert.equal(step.id, "submit-review");
  assert.equal(step.href, "#profile-review");
  assert.match(step.message, /does not publish/i);
  const rejected = nextProfileStep({
    detailsSaved: true,
    publicationStatus: "published",
    photos: countPhotos(["rejected"]),
    answeredQuestionKeys: answerKeys,
    discoveryLaunchOpen: true,
  });
  assert.notEqual(rejected.id, "discover");
  const worldwide = applyDiscoveryFilters([
    { candidate_id: "1", display_name: "Amina", age: 29, country: "KE", region: "Kisii", city: "Kisii", bio: "", interests: [], relationship_intention: "Serious relationship", compatibility_score: 1, compatibility_reasons: [] },
    { candidate_id: "2", display_name: "Leo", age: 31, country: "US", region: "California", city: "Los Angeles", bio: "", interests: [], relationship_intention: "Serious relationship", compatibility_score: 1, compatibility_reasons: [] },
  ], DEFAULT_DISCOVERY_FILTERS);
  assert.equal(worldwide.length, 2);
});

test("profile journey reaches review without publishing, and a missing migration stays a draft", () => {
  assert.match(profileDetailsSavedNotice({
    hadProfile: false, recoveredDuplicate: false, regionStored: true, publicationStatus: "draft",
  }), /Next, add a photo/);
  assert.match(profileDetailsSavedNotice({
    hadProfile: false, recoveredDuplicate: false, regionStored: false, publicationStatus: "draft",
  }), /location migration is applied/);
  assert.equal(nextProfileStep({
    detailsSaved: true, publicationStatus: "draft", photos: countPhotos([]), answeredQuestionKeys: [], discoveryLaunchOpen: false,
  }).id, "upload-photo");
  assert.equal(nextProfileStep({
    detailsSaved: true, publicationStatus: "draft", photos: countPhotos(["pending"]), answeredQuestionKeys: [], discoveryLaunchOpen: false,
  }).id, "compatibility");
  const review = nextProfileStep({
    detailsSaved: true, publicationStatus: "draft", photos: countPhotos(["pending"]), answeredQuestionKeys: answerKeys, discoveryLaunchOpen: false,
  });
  assert.equal(review.id, "submit-review");
  const decision = reviewSubmissionDecision({
    actorId, profileUserId: actorId, publicationStatus: "draft", displayName: "Amina", country: "KE",
    gender: "Woman", seeking: "Men", relationshipIntention: "Serious relationship", age: 29,
    dateOfBirth: "1997-04-02", photoStatuses: ["pending"], answerKeys, today: "2026-12-17",
    emailConfirmed: true, accountDeleted: false, accountBanned: false,
  });
  assert.deepEqual(decision, { ok: true, status: "pending_review", changed: true });
  const auto = reviewSubmissionDecision({
    actorId, profileUserId: actorId, publicationStatus: "draft", displayName: "Amina", country: "KE",
    gender: "Woman", seeking: "Men", relationshipIntention: "Serious relationship", age: 29,
    dateOfBirth: "1997-04-02", photoStatuses: ["approved"], answerKeys, today: "2026-12-17",
    emailConfirmed: true, accountDeleted: false, accountBanned: false,
  });
  assert.deepEqual(auto, { ok: true, status: "published", changed: true });
  assert.match(describeReviewSubmitError("Could not find the function public.joyheart_submit_profile_for_review in the schema cache"), /stay saved as a draft/);
  assert.doesNotMatch(describeReviewSubmitError("Could not find the function"), /published/i);
  const closed = canDiscoverPair(member(), member({ id: otherId, gender: "Man", seeking: "Women" }), { ...open, launchOpen: false });
  assert.equal(closed, false);
  assert.equal(canDiscoverPair(member(), member({ id: otherId, gender: "Man", seeking: "Women", approvedPhoto: false }), open), false);
});



