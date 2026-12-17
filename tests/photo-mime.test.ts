import assert from "node:assert/strict";
import test from "node:test";
import { canonicalPhotoMime, isGenericPhotoMime } from "../app/lib/photos/photo-mime.ts";

test("treats browser JPEG aliases as image/jpeg", () => {
  assert.equal(canonicalPhotoMime("image/jpg"), "image/jpeg");
  assert.equal(canonicalPhotoMime("image/pjpeg"), "image/jpeg");
  assert.equal(canonicalPhotoMime("image/x-jpeg"), "image/jpeg");
  assert.equal(canonicalPhotoMime("image/x-citrix-jpeg"), "image/jpeg");
  assert.equal(canonicalPhotoMime("Image/JPEG; charset=binary"), "image/jpeg");
  assert.equal(canonicalPhotoMime("image/x-png"), "image/png");
  assert.equal(canonicalPhotoMime("image/x-webp"), "image/webp");
  assert.equal(isGenericPhotoMime(""), true);
  assert.equal(isGenericPhotoMime("application/octet-stream"), true);
  assert.equal(isGenericPhotoMime("binary/octet-stream"), true);
});

test("does not treat a different declared type as the processor type", () => {
  assert.equal(canonicalPhotoMime("text/html"), "text/html");
  assert.equal(isGenericPhotoMime("text/html"), false);
  assert.equal(isGenericPhotoMime("image/jpeg"), false);
});
