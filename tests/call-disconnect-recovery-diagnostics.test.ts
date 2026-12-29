import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const controls = readFileSync(new URL("../components/messaging/LiveCallControls.tsx", import.meta.url), "utf8");

test("call recovery watches both ICE and aggregate peer connection states", () => {
  assert.match(controls, /pc\.oniceconnectionstatechange/);
  assert.match(controls, /pc\.onconnectionstatechange/);
  assert.match(controls, /iceConnectionState==="disconnected"/);
  assert.match(controls, /iceConnectionState==="failed"/);
  assert.match(controls, /connectionState==="disconnected"/);
  assert.match(controls, /connectionState==="failed"/);
});

test("temporary disconnect gets a bounded recovery grace before local media is reset", () => {
  assert.match(controls, /},8_000\)/);
  assert.match(controls, /Connection interrupted\. Trying to recover/);
  assert.match(controls, /Connection lost\. Your call is still open\. Tap Retry to reconnect/);
  assert.match(controls, /stopMedia\(\)/);
});

test("connected state clears recovery timer and existing retry path remains available", () => {
  assert.match(controls, /clearRecovery\(\);setStatus\("Connected securely\."\)/);
  assert.match(controls, /!peer\.current\?<button disabled=\{busy\} onClick=\{\(\)=>void connect\(call\)\}>Retry<\/button>/);
});

test("media diagnostics sample WebRTC stats and track mute/unmute without logging SDP or credentials", () => {
  assert.match(controls, /mediaStatsTimer\.current=setInterval/);
  assert.match(controls, /summarizePeerStats\(pc\)/);
  assert.match(controls, /e\.track\.onmute/);
  assert.match(controls, /e\.track\.onunmute/);
  assert.match(controls, /remote media track resumed/);
  assert.doesNotMatch(controls, /console\.(?:info|warn|error)\([^\n]*(?:localDescription|remoteDescription|\.sdp|credential|authorization)/i);
});

test("diagnostic and disconnect timers are cleared on reset and unmount", () => {
  assert.match(controls, /clearTimeout\(disconnectGraceTimer\.current\)/);
  assert.match(controls, /clearInterval\(mediaStatsTimer\.current\)/);
});
