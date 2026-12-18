import assert from "node:assert/strict";
import test from "node:test";
import { validatePhotoReview } from "../app/lib/staff/photo-review.ts";

const photoId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";

test("approval with reason null succeeds and stores null", () => {
  const result = validatePhotoReview({ photoId, decision: "approved", reason: null });
  assert.equal(result.ok, true);
  if (result.ok) {
    assert.equal(result.decision, "approved");
    assert.equal(result.reason, null);
  }
});

test("approval with omitted reason succeeds and stores null", () => {
  const result = validatePhotoReview({ photoId, decision: "approved" });
  assert.equal(result.ok, true);
  if (result.ok) assert.equal(result.reason, null);
});

test("approval with a short optional reason succeeds and trims it", () => {
  const result = validatePhotoReview({ photoId, decision: "approved", reason: "  clear face  " });
  assert.equal(result.ok, true);
  if (result.ok) assert.equal(result.reason, "clear face");
});

test("rejection with a valid reason succeeds and trims it", () => {
  const result = validatePhotoReview({ photoId, decision: "rejected", reason: "  no face visible  " });
  assert.equal(result.ok, true);
  if (result.ok) {
    assert.equal(result.decision, "rejected");
    assert.equal(result.reason, "no face visible");
  }
});

test("rejection with null, empty, or whitespace-only reason fails", () => {
  for (const reason of [null, "", "   ", "\t\n"]) {
    const result = validatePhotoReview({ photoId, decision: "rejected", reason });
    assert.equal(result.ok, false);
    if (!result.ok) assert.equal(result.error, "Invalid photo review details.");
  }
});

test("invalid photo IDs are rejected", () => {
  for (const bad of ["", "not-a-uuid", "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa"]) {
    const result = validatePhotoReview({ photoId: bad, decision: "approved", reason: null });
    assert.equal(result.ok, false);
  }
});

test("invalid decisions and non-string reasons are rejected", () => {
  assert.equal(validatePhotoReview({ photoId, decision: "maybe", reason: null }).ok, false);
  assert.equal(validatePhotoReview({ photoId, decision: "approved", reason: 1 }).ok, false);
  assert.equal(validatePhotoReview({ photoId, decision: "approved", reason: { text: "x" } }).ok, false);
});

test("reason longer than 500 characters is rejected", () => {
  const result = validatePhotoReview({ photoId, decision: "approved", reason: "a".repeat(501) });
  assert.equal(result.ok, false);
});
