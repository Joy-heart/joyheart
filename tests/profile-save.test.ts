import { test } from "node:test";
import assert from "node:assert/strict";
import { createClient } from "@supabase/supabase-js";
import { describeProfileSaveError, profileSaveDestination, saveMemberProfile } from "../app/lib/profile/profile-save.ts";

const userId = "11111111-1111-1111-1111-111111111111";
const fields = {
  display_name: "Amina",
  country: "KE",
  city: "Nairobi",
  bio: "Hello",
  gender: "Woman",
  seeking: "Men",
  relationship_intention: "Long-term relationship",
  interests: ["Travel"],
};

function clientFor(hadProfile: boolean, requests: Array<{ method: string; url: string; prefer: string | null; body: string | null }>) {
  return createClient("https://example.supabase.co", "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.e30.x", {
    auth: { persistSession: false, autoRefreshToken: false },
    global: {
      fetch: async (input, init) => {
        const headers = new Headers(init?.headers);
        const method = init?.method ?? "GET";
        requests.push({
          method,
          url: String(input),
          prefer: headers.get("prefer"),
          body: typeof init?.body === "string" ? init.body : null,
        });
        if (method === "GET") {
          return new Response(JSON.stringify(hadProfile ? [{ user_id: userId }] : []), {
            status: 200,
            headers: { "content-type": "application/json" },
          });
        }
        return new Response("", { status: 201 });
      },
    },
  });
}

test("a first save inserts without asking for returned columns and opens Discovery", async () => {
  const requests: Array<{ method: string; url: string; prefer: string | null; body: string | null }> = [];
  const result = await saveMemberProfile(clientFor(false, requests), userId, fields);
  assert.equal(result.destination, "/discover?welcome=1");
  assert.equal(profileSaveDestination(false), "/discover?welcome=1");
  const write = requests.find((request) => request.method === "POST");
  assert.ok(write);
  const url = new URL(write.url);
  assert.equal(url.pathname, "/rest/v1/profiles");
  assert.equal(url.searchParams.get("select"), null);
  assert.equal(write.prefer, null);
  assert.match(write.body ?? "", /"user_id":"11111111-1111-1111-1111-111111111111"/);
  assert.doesNotMatch(write.body ?? "", /"age"/);
});

test("a later save updates without return=representation and stays on Account", async () => {
  const requests: Array<{ method: string; url: string; prefer: string | null; body: string | null }> = [];
  const result = await saveMemberProfile(clientFor(true, requests), userId, fields);
  assert.equal(result.hadProfile, true);
  assert.equal(result.destination, null);
  const write = requests.find((request) => request.method === "PATCH");
  assert.ok(write);
  const url = new URL(write.url);
  assert.equal(url.searchParams.get("select"), null);
  assert.equal(url.searchParams.get("user_id"), `eq.${userId}`);
  assert.equal(write.prefer, null);
  assert.doesNotMatch(write.body ?? "", /user_id/);
});

test("a missing private birth date is explained, and a missing table is not confused with a column error", () => {
  assert.match(describeProfileSaveError(new Error("JOYHEART_PRIVATE_BIRTH_DATE_REQUIRED")), /date of birth/i);
  assert.match(describeProfileSaveError(new Error('null value in column "age" of relation "profiles" violates not-null constraint')), /date of birth/i);
  assert.match(describeProfileSaveError(new Error('relation "profiles" does not exist')), /migration/i);
  assert.equal(describeProfileSaveError(new Error("permission denied for table profiles")), "permission denied for table profiles");
});
