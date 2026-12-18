import assert from "node:assert/strict";
import test from "node:test";
import { canonicalPhotoMime, isGenericPhotoMime } from "../app/lib/photos/photo-mime.ts";
import { classifyPhotoUploadFailure } from "../app/lib/photos/photo-upload-failure.ts";

test("accepts browser and Android MIME aliases while preserving signature validation", () => {
  assert.equal(canonicalPhotoMime("image/jpg"), "image/jpeg");
  assert.equal(canonicalPhotoMime("image/pjpeg"), "image/jpeg");
  assert.equal(canonicalPhotoMime("Image/JPEG; charset=binary"), "image/jpeg");
  assert.equal(canonicalPhotoMime("image/x-png"), "image/png");
  assert.equal(canonicalPhotoMime("image/x-webp"), "image/webp");
  assert.equal(isGenericPhotoMime(""), true);
  assert.equal(isGenericPhotoMime("application/octet-stream"), true);
  assert.equal(isGenericPhotoMime("binary/octet-stream"), true);
  assert.equal(isGenericPhotoMime("text/html"), false);
  assert.equal(canonicalPhotoMime("text/html"), "text/html");
});

test("does not mislabel Worker codec initialization and encoding faults as invalid user images", () => {
  for (const stage of ["jpeg_decoder_init", "jpeg_decoder_warmup", "png_decoder_init", "webp_decoder_init", "webp_encoder_init", "encode", "digest"]) {
    assert.equal(classifyPhotoUploadFailure({ name: "PhotoValidationError", stage }), "PROCESS_FAILED", stage);
  }
  for (const stage of ["input", "header", "decode"]) {
    assert.equal(classifyPhotoUploadFailure({ name: "PhotoValidationError", stage }), "INVALID_IMAGE", stage);
  }
  assert.equal(classifyPhotoUploadFailure(new Error("unexpected")), "PROCESS_FAILED");
});
