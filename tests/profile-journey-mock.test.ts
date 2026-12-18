import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { saveMemberProfile, profileDetailsSavedNotice, describeReviewSubmitError, type EditableProfileFields } from "../app/lib/profile/profile-save.ts";
import { countPhotos, nextProfileStep, PERSONALITY_QUESTION_KEYS } from "../app/lib/profile/completion.ts";
import { allCompatibilityQuestionsAnswered, readOwnAnswerKeys } from "../app/lib/profile/own-answers.ts";
import { reviewSubmissionDecision } from "../app/lib/profile/review-submission.ts";
import { applyDiscoveryFilters, DEFAULT_DISCOVERY_FILTERS, type DiscoveryCandidate } from "../app/lib/discovery/filters.ts";
import { canDiscoverPair, mutualLikeCreatesMatch, type MemberFixture, type PairContext } from "../app/lib/discovery/matching-rules.ts";
import { validateRegion } from "../app/lib/locations/regions.ts";

const memberId = "11111111-1111-4111-8111-111111111111";
const otherId = "22222222-2222-4222-8222-222222222222";
const answers = {
  communication: "A thoughtful conversation",
  weekend: "Quiet time and recharging",
  conflict: "Talk it through calmly",
  values: "Trust and honesty",
  affection: "Words and encouragement",
  pace: "Slow and intentional",
};
const details: EditableProfileFields = {
  display_name: "Amina",
  country: "KE",
  region: "Kisii",
  city: "Kisii",
  bio: "Hello",
  gender: "Woman",
  seeking: "Men",
  relationship_intention: "Serious relationship",
  interests: ["Music"],
};

type Row = Record<string, unknown>;

function memorySupabase(options: { regionColumn: boolean; submitInstalled: boolean; launchOpen: boolean; saveFails?: boolean }) {
  const profiles = new Map<string, Row>();
  const answerRows = new Map<string, Row>();
  const calls: string[] = [];

  function from(table: string) {
    const query: { action: "select" | "insert" | "update"; values?: Row; filters: Array<[string, unknown]> } = { action: "select", filters: [] };
    const execute = async () => {
      calls.push(`${table}:${query.action}`);
      if (table === "profiles") {
        if (query.action === "select") {
          const id = String(query.filters.find(([column]) => column === "user_id")?.[1] ?? "");
          const row = profiles.get(id);
          return { data: row ? { user_id: row.user_id } : null, error: null };
        }
        if (query.values && "region" in query.values && !options.regionColumn) {
          return { data: null, error: { code: "42703", message: 'column "region" of relation "profiles" does not exist' } };
        }
        if (query.action === "insert") {
          const id = String(query.values?.user_id ?? "");
          if (profiles.has(id)) return { data: null, error: { code: "23505", message: "duplicate key value violates unique constraint profiles_pkey" } };
          profiles.set(id, { ...query.values, publication_status: "draft" });
          return { data: null, error: null };
        }
        const id = String(query.filters.find(([column]) => column === "user_id")?.[1] ?? "");
        const current = profiles.get(id);
        if (!current) return { data: null, error: { message: "profile not found" } };
        profiles.set(id, { ...current, ...query.values });
        return { data: null, error: null };
      }
      if (table === "member_personality_answers") {
        const id = String(query.filters.find(([column]) => column === "user_id")?.[1] ?? "");
        const row = answerRows.get(id) ?? null;
        return { data: row, error: null };
      }
      return { data: null, error: { message: `unexpected table ${table}` } };
    };
    const builder = {
      select() { query.action = "select"; return builder; },
      insert(values: Row) { query.action = "insert"; query.values = values; return builder; },
      update(values: Row) { query.action = "update"; query.values = values; return builder; },
      eq(column: string, value: unknown) { query.filters.push([column, value]); return builder; },
      maybeSingle() { return execute(); },
      then(onFulfilled: (value: unknown) => unknown, onRejected?: (reason: unknown) => unknown) {
        return execute().then(onFulfilled, onRejected);
      },
    };
    return builder;
  }

  return {
    calls,
    profiles,
    answerRows,
    from,
    async rpc(name: string, args?: Record<string, unknown>) {
      calls.push(name);
      if (name === "joyheart_save_member_compatibility_settings") {
        if (options.saveFails) return { data: null, error: { message: "save failed" } };
        answerRows.set(memberId, { user_id: memberId, answers: args?.p_answers });
        return { data: null, error: null };
      }
      if (name === "joyheart_submit_profile_for_review") {
        if (!options.submitInstalled) {
          return { data: null, error: { message: "Could not find the function public.joyheart_submit_profile_for_review in the schema cache" } };
        }
        const row = profiles.get(memberId);
        if (!row || row.publication_status !== "draft") return { data: row?.publication_status ?? null, error: null };
        row.publication_status = "pending_review";
        return { data: "pending_review", error: null };
      }
      if (name === "joyheart_discovery_launch_open") return { data: options.launchOpen, error: null };
      if (name === "joyheart_discover_candidates") return { data: options.launchOpen ? [{ candidate_id: otherId }] : [], error: null };
      return { data: null, error: { message: `unexpected rpc ${name}` } };
    },
  };
}

function walkFiles(dir: string, found: string[] = []) {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) walkFiles(path, found);
    else if (/\.(ts|tsx)$/.test(name)) found.push(path);
  }
  return found;
}

test("mocked profile journey saves details, answers, and review without publishing", async () => {
  const supabase = memorySupabase({ regionColumn: true, submitInstalled: true, launchOpen: false });
  const saved = await saveMemberProfile(supabase as never, memberId, details);
  assert.equal(saved.regionStored, true);
  assert.equal(saved.hadProfile, false);
  const row = supabase.profiles.get(memberId);
  assert.equal(row?.publication_status, "draft");
  assert.equal(row?.region, "Kisii");
  assert.equal(row?.city, "Kisii");
  assert.equal("age" in (row ?? {}), false);
  assert.match(profileDetailsSavedNotice({ ...saved, publicationStatus: "draft" }), /Next, add a photo/);
  assert.equal(nextProfileStep({
    detailsSaved: true, publicationStatus: "draft", photos: countPhotos([]), answeredQuestionKeys: [], discoveryLaunchOpen: false,
  }).id, "upload-photo");

  for (const [statuses, expected] of [
    [["pending"], "compatibility"],
    [["rejected"], "upload-photo"],
    [[], "upload-photo"],
    [["approved"], "compatibility"],
  ] as const) {
    assert.equal(nextProfileStep({
      detailsSaved: true, publicationStatus: "draft", photos: countPhotos([...statuses]), answeredQuestionKeys: [], discoveryLaunchOpen: true,
    }).id, expected);
  }

  assert.equal(allCompatibilityQuestionsAnswered(answers), true);
  const failed = memorySupabase({ regionColumn: true, submitInstalled: true, launchOpen: false, saveFails: true });
  const failure = await failed.rpc("joyheart_save_member_compatibility_settings", { p_answers: answers });
  assert.ok(failure.error);
  assert.equal(readOwnAnswerKeys(memberId, null, true).status, "unknown");
  assert.equal(failed.answerRows.has(memberId), false);

  const save = await supabase.rpc("joyheart_save_member_compatibility_settings", { p_answers: answers });
  assert.equal(save.error, null);
  const refreshed = await supabase.from("member_personality_answers").select("user_id, answers").eq("user_id", memberId).maybeSingle();
  const own = readOwnAnswerKeys(memberId, refreshed.data, Boolean(refreshed.error));
  assert.equal(own.status, "complete");
  const someoneElse = readOwnAnswerKeys(memberId, { user_id: otherId, answers }, false);
  assert.equal(someoneElse.status, "unknown");
  const review = nextProfileStep({
    detailsSaved: true,
    publicationStatus: "draft",
    photos: countPhotos(["pending"]),
    answeredQuestionKeys: own.status === "complete" ? own.keys : [],
    discoveryLaunchOpen: false,
  });
  assert.equal(review.href, "#profile-review");

  const decision = reviewSubmissionDecision({
    actorId: memberId,
    profileUserId: memberId,
    publicationStatus: "draft",
    displayName: details.display_name,
    country: details.country,
    gender: details.gender,
    seeking: details.seeking,
    relationshipIntention: details.relationship_intention,
    age: 29,
    dateOfBirth: "1997-04-02",
    photoStatuses: ["pending"],
    answerKeys: PERSONALITY_QUESTION_KEYS,
    today: "2026-12-17",
    emailConfirmed: true,
    accountDeleted: false,
    accountBanned: false,
  });
  assert.deepEqual(decision, { ok: true, status: "photo_pending", changed: false });
  const submitted = await supabase.rpc("joyheart_submit_profile_for_review");
  assert.equal(submitted.data, "pending_review");
  assert.equal(supabase.profiles.get(memberId)?.publication_status, "pending_review");
  assert.notEqual(supabase.profiles.get(memberId)?.publication_status, "published");
});

test("a missing migration reports failure and does not claim the profile was published", async () => {
  const supabase = memorySupabase({ regionColumn: false, submitInstalled: false, launchOpen: false });
  const saved = await saveMemberProfile(supabase as never, memberId, details);
  assert.equal(saved.regionStored, false);
  assert.equal(supabase.profiles.get(memberId)?.display_name, "Amina");
  assert.equal("region" in (supabase.profiles.get(memberId) ?? {}), false);
  assert.match(profileDetailsSavedNotice({ ...saved, publicationStatus: "draft" }), /location migration is applied/);
  const submit = await supabase.rpc("joyheart_submit_profile_for_review");
  assert.match(describeReviewSubmitError(String(submit.error?.message ?? "")), /stay saved as a draft/);
  assert.equal(supabase.profiles.get(memberId)?.publication_status, "draft");
});

test("mocked discovery keeps the launch flag, safety rules, and broad location filters", async () => {
  const closed = memorySupabase({ regionColumn: true, submitInstalled: true, launchOpen: false });
  const hidden = await closed.rpc("joyheart_discover_candidates", { p_limit: 20 });
  assert.deepEqual(hidden.data, []);
  const openClient = memorySupabase({ regionColumn: true, submitInstalled: true, launchOpen: true });
  const shown = await openClient.rpc("joyheart_discover_candidates", { p_limit: 20 });
  assert.equal(Array.isArray(shown.data) ? shown.data.length : 0, 1);

  const actor: MemberFixture = {
    id: memberId, emailConfirmed: true, age: 29, published: true, approvedPhoto: true,
    gender: "Woman", seeking: "Men", country: "KE", region: "Kisii", city: "Kisii",
    intention: "Serious relationship", discoveryEnabled: true, ageMin: 18, ageMax: 99,
    preferredCountries: [], preferredIntentions: [],
  };
  const candidate: MemberFixture = {
    ...actor, id: otherId, gender: "Man", seeking: "Women", country: "US", region: "California", city: "Los Angeles",
  };
  const clear: PairContext = { launchOpen: true, blocks: [], likes: [], passes: [] };
  assert.equal(canDiscoverPair(actor, candidate, clear), true);
  assert.equal(canDiscoverPair(candidate, actor, clear), true);
  assert.equal(canDiscoverPair(actor, candidate, { ...clear, launchOpen: false }), false);
  assert.equal(canDiscoverPair(actor, candidate, { ...clear, blocks: [[candidate.id, actor.id]] }), false);
  assert.equal(canDiscoverPair(actor, candidate, { ...clear, passes: [[actor.id, candidate.id]] }), false);
  assert.equal(canDiscoverPair(actor, { ...candidate, approvedPhoto: false }, clear), false);
  assert.equal(mutualLikeCreatesMatch(actor, candidate, clear, true, true), true);

  const people: DiscoveryCandidate[] = [
    { candidate_id: otherId, display_name: "Leo", age: 31, country: "US", region: "California", city: "Los Angeles", bio: "", interests: [], relationship_intention: "Serious relationship", compatibility_score: 1, compatibility_reasons: [] },
    { candidate_id: "33333333-3333-4333-8333-333333333333", display_name: "Amina", age: 29, country: "KE", region: "Kisii", city: "Kisii", bio: "", interests: [], relationship_intention: "Serious relationship", compatibility_score: 1, compatibility_reasons: [] },
  ];
  assert.equal(applyDiscoveryFilters(people, DEFAULT_DISCOVERY_FILTERS).length, 2);
  assert.equal(applyDiscoveryFilters(people, { ...DEFAULT_DISCOVERY_FILTERS, region: "Kisii" }).length, 1);
  assert.deepEqual(validateRegion("KE", "Kisii"), { ok: true, value: "Kisii" });
  assert.equal(validateRegion("KE", "").ok, true);
});

test("profile and discovery code does not request GPS or an exact address", () => {
  const files = walkFiles(new URL("../app", import.meta.url).pathname);
  const combined = files.map((file) => readFileSync(file, "utf8")).join("\n");
  assert.doesNotMatch(combined, /geolocation|getCurrentPosition|latitude|longitude/);
  assert.match(readFileSync(new URL("../app/components/profile/ProfileSetup.tsx", import.meta.url), "utf8"), /exact address and GPS are never requested/);
});
