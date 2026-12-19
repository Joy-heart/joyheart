import assert from "node:assert/strict";
import test from "node:test";
import { canonicalPhotoMime, isGenericPhotoMime, isSupportedPhotoFile } from "../app/lib/photos/photo-mime.ts";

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

test("accepts supported image MIME aliases and Android generic MIME with safe extensions", () => {
  assert.equal(isSupportedPhotoFile("photo.jpg", "image/jpeg"), true);
  assert.equal(isSupportedPhotoFile("photo.jpeg", "image/jpg"), true);
  assert.equal(isSupportedPhotoFile("photo.png", "image/png"), true);
  assert.equal(isSupportedPhotoFile("photo.webp", "image/webp"), true);
  assert.equal(isSupportedPhotoFile("photo.jpg", ""), true);
  assert.equal(isSupportedPhotoFile("photo.jpeg", "application/octet-stream"), true);
  assert.equal(isSupportedPhotoFile("photo.png", "binary/octet-stream"), true);
  assert.equal(isSupportedPhotoFile("photo.webp", "application/octet-stream"), true);
});

test("rejects unsupported formats and generic MIME without a supported extension", () => {
  assert.equal(isSupportedPhotoFile("photo.gif", "image/gif"), false);
  assert.equal(isSupportedPhotoFile("photo.heic", "image/heic"), false);
  assert.equal(isSupportedPhotoFile("photo.jpg", "text/html"), false);
  assert.equal(isSupportedPhotoFile("photo.exe", ""), false);
  assert.equal(isSupportedPhotoFile("photo", "application/octet-stream"), false);
});
