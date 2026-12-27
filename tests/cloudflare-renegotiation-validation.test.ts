import assert from "node:assert/strict";
import { test } from "node:test";
import {
  cloudflareProviderHttpStatus,
  isValidCloudflareRenegotiationResult,
} from "../app/lib/messaging/cloudflare-renegotiation-validation.ts";

test("renegotiation accepts a plain successful Cloudflare result", () => {
  assert.equal(isValidCloudflareRenegotiationResult({}), true);
  assert.equal(isValidCloudflareRenegotiationResult({ success: true, metadata: { region: "test" } }), true);
});

test("renegotiation accepts a valid optional SDP answer", () => {
  assert.equal(isValidCloudflareRenegotiationResult({
    sessionDescription: { type: "answer", sdp: "v=0\\r\\n..." },
  }), true);
});

test("renegotiation rejects malformed or provider-error responses", () => {
  assert.equal(isValidCloudflareRenegotiationResult(null), false);
  assert.equal(isValidCloudflareRenegotiationResult([]), false);
  assert.equal(isValidCloudflareRenegotiationResult("ok"), false);
  assert.equal(isValidCloudflareRenegotiationResult({ errorCode: "bad_request" }), false);
  assert.equal(isValidCloudflareRenegotiationResult({ errorDescription: "The answer was rejected." }), false);
  assert.equal(isValidCloudflareRenegotiationResult({ errors: [{ code: "bad_request" }] }), false);
  assert.equal(isValidCloudflareRenegotiationResult({
    sessionDescription: { type: "offer", sdp: "v=0" },
  }), false);
  assert.equal(isValidCloudflareRenegotiationResult({
    sessionDescription: { type: "answer", sdp: "" },
  }), false);
});

test("provider HTTP status extraction does not expose provider response content", () => {
  assert.equal(cloudflareProviderHttpStatus(new Error("Cloudflare Realtime request failed (422)")), 422);
  assert.equal(cloudflareProviderHttpStatus(new Error("network timeout")), null);
  assert.equal(cloudflareProviderHttpStatus("Cloudflare Realtime request failed (500)"), null);
});
