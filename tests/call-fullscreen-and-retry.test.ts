import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const controls = readFileSync(new URL("../components/messaging/LiveCallControls.tsx", import.meta.url), "utf8");
const styles = readFileSync(new URL("../app/globals.css", import.meta.url), "utf8");

test("media failures preserve the accepted call and expose retry instead of silently ending it", () => {
  assert.match(controls, /Your call is still open\. Check your connection and tap Retry/);
  assert.match(controls, /Retry connection/);
  assert.doesNotMatch(controls, /The media connection failed\. The call has been ended\./);
  assert.doesNotMatch(controls, /if\(next==="active"\)\{stopMedia\(\);setCall\(null\);void api/);
});

test("active and incoming calls use a dedicated accessible full-screen call stage", () => {
  assert.match(controls, /className="joyheart-call-stage" role="dialog" aria-modal="true"/);
  assert.match(controls, /joyheart-call-stage-answer/);
  assert.match(controls, /joyheart-call-stage-end/);
  assert.match(controls, /joyheart-call-remote-video/);
  assert.match(styles, /\.joyheart-call-stage\s*\{\s*position:\s*fixed/);
  assert.match(styles, /env\(safe-area-inset-top\)/);
});


test("video playback is muted because the dedicated audio element owns remote audio output", () => {
  assert.match(controls, /element\.muted=label==="video"/);
  assert.match(controls, /audioEl\.current,remoteStream,"audio"/);
  assert.match(controls, /videoEl\.current,remoteStream,"video"/);
});


test("call readiness waits for actual remote media tracks after SFU renegotiation", () => {
  assert.match(controls, /waitForRemoteMedia\(incoming,session\.call_type\)/);
  assert.match(controls, /diagnosticStage="wait_for_remote_media"/);
  assert.match(controls, /remote audio did not arrive/);
  assert.match(controls, /remote audio or video did not arrive/);
});


test("SFU subscription and remote track events expose bounded diagnostics for media delivery", () => {
  assert.match(controls, /remote SFU track received/);
  assert.match(controls, /kind:e\\.track\\.kind,mid:e\\.transceiver\\.mid/);
  assert.match(controls, /SFU remote subscription accepted/);
  assert.match(controls, /returnedTrackCount:subscriptionTracks\\.length/);
});

test("ICE gathering timeout fails closed instead of sending an incomplete SDP offer", () => {
  assert.match(controls, /pc\.iceGatheringState!==\"complete\"/);
  assert.match(controls, /reject\(new Error\(\"Your network did not finish preparing the media connection/);
  assert.match(controls, /candidateCount===0/);
  assert.match(controls, /ICE_GATHERING_TIMEOUT_MS = 30_000/);
  assert.match(controls, /timeoutMs:ICE_GATHERING_TIMEOUT_MS/);
  assert.match(controls, /No usable network route was found for the call/);
  assert.doesNotMatch(controls, /setTimeout\(\(\)=>\{pc\.removeEventListener\(\"icegatheringstatechange\",check\);resolve\(\);\},8000\)/);
});

test("failed media setup records privacy-safe ICE and RTP counters without SDP or addresses", () => {
  assert.match(controls, /summarizePeerStats/);
  assert.match(controls, /candidatePairState/);
  assert.match(controls, /localCandidateType/);
  assert.match(controls, /remoteCandidateType/);
  assert.match(controls, /bytesReceived/);
  assert.match(controls, /packetsLost/);
  assert.match(controls, /networkDiagnostics/);
});


test("mobile browsers can retry blocked remote audio playback from a user gesture", () => {
  assert.match(controls, /remoteAudioBlocked&&remoteStream/);
  assert.match(controls, /Enable audio/);
  assert.match(controls, /async function enableRemoteAudio\(\)/);
  assert.match(controls, /element\.muted=false/);
  assert.match(controls, /await element\.play\(\)/);
  assert.match(controls, /setRemoteAudioBlocked\(false\)/);
  assert.match(controls, /manual remote audio playback failed/);
});


test("missing remote audio is not mislabeled as a Chrome playback permission failure", () => {
  assert.match(controls, /hasLiveRemoteAudio=stream\.getAudioTracks\(\)\.some\(track=>track\.readyState===\"live\"\)/);
  assert.match(controls, /Waiting for the other member's audio track\. This is a media-delivery issue/);
  assert.match(controls, /setRemoteAudioBlocked\(hasLiveRemoteAudio\)/);
  assert.match(controls, /remote audio flow snapshot/);
  assert.match(controls, /Your browser could not start audio playback\. Tap Enable audio to try again\./);
});

test("mobile media permission startup is bounded and late getUserMedia streams are stopped", () => {
  assert.match(controls, /MEDIA_PERMISSION_TIMEOUT_MS = 25_000/);
  assert.match(controls, /requestCallMedia\(navigator\.mediaDevices,session\.call_type\)/);
  assert.match(controls, /The microphone or camera did not become ready/);
  assert.match(controls, /if \(timedOut\) lateStream\.getTracks\(\)\.forEach\(\(track\) => track\.stop\(\)\)/);
  assert.match(controls, /local media request failed/);
});

test("slow mobile ICE and peer connection setup receive longer bounded windows", () => {
  assert.match(controls, /ICE_GATHERING_TIMEOUT_MS = 30_000/);
  assert.match(controls, /PEER_CONNECTION_TIMEOUT_MS = 25_000/);
  assert.match(controls, /media service connected, but remote audio did not arrive/);
});
