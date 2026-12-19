import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const setup = readFileSync(new URL("../app/components/profile/ProfileSetup.tsx", import.meta.url), "utf8");
const uploader = readFileSync(new URL("../app/components/profile/ProfilePhotoUpload.tsx", import.meta.url), "utf8");

test("profile photo callbacks stay stable across parent renders", () => {
  assert.match(setup, /import \{[^}]*useCallback[^}]*\} from "react"/);
  assert.match(setup, /const handlePhotoCounts = useCallback\(/);
  assert.match(setup, /const handlePhotoUploaded = useCallback\(/);
  assert.match(setup, /onCounts=\{handlePhotoCounts\}/);
  assert.match(setup, /onUploaded=\{handlePhotoUploaded\}/);
  assert.match(uploader, /\}, \[profileReady, onCounts\]\);/);
});

test("removing a photo updates the parent completion counts", () => {
  const removePhoto = uploader.slice(uploader.indexOf("async function removePhoto"), uploader.indexOf("const activeCount"));
  assert.match(removePhoto, /const remainingPhotos = photos\.filter/);
  assert.match(removePhoto, /setPhotos\(remainingPhotos\)/);
  assert.match(removePhoto, /onCounts\?\.\(countPhotos\(remainingPhotos\.map/);
});
