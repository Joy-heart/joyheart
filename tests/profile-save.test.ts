import { test } from "node:test";
import assert from "node:assert/strict";
import { describeProfileSaveError, PROFILE_SAVE_RETURNING, profileSaveDestination } from "../app/lib/profile/profile-save.ts";

test("the first successful profile insert opens private Discovery", () => {
  assert.equal(profileSaveDestination(false), "/discover?welcome=1");
});

test("a later profile edit stays on Account", () => {
  assert.equal(profileSaveDestination(true), null);
});

test("profile writes return only a column members can select", () => {
  assert.equal(PROFILE_SAVE_RETURNING, "user_id");
  assert.doesNotMatch(PROFILE_SAVE_RETURNING, /gender|seeking|publication_status|is_visible|\*/);
});

test("a column permission failure is not mistaken for a missing migration", () => {
  const message = describeProfileSaveError(new Error("permission denied for table profiles"));
  assert.match(message, /private field/i);
  assert.doesNotMatch(message, /migration/i);
});

test("a missing private birth date is explained without dropping the member on the page", () => {
  assert.match(describeProfileSaveError({ message: "JOYHEART_PRIVATE_BIRTH_DATE_REQUIRED" }), /date of birth/i);
});
