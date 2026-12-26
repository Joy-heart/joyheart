import assert from "node:assert/strict";
import { test } from "node:test";
import {
  cloudflareSfuRequest,
  createTurnIceServers,
} from "../app/lib/messaging/cloudflare-realtime-server.ts";

const env = {
  CLOUDFLARE_REALTIME_APP_ID: "app-id",
  CLOUDFLARE_REALTIME_APP_TOKEN: "app-secret",
  TURN_TOKEN_ID: "turn-key-id",
  TURN_TOKEN: "turn-key-secret",
};

test("TURN credentials are generated server-side with a bounded three-hour TTL", async () => {
  let request: { url: string; init: RequestInit } | null = null;
  const result = await createTurnIceServers(env, async (input, init) => {
    request = { url: String(input), init: init ?? {} };
    return Response.json({
      iceServers: [{ urls: ["turn:turn.cloudflare.com:443"], username: "short-lived", credential: "ephemeral" }],
    }, { status: 201 });
  });
  assert.equal(request?.url, "https://rtc.live.cloudflare.com/v1/turn/keys/turn-key-id/credentials/generate-ice-servers");
  assert.equal(request?.init.method, "POST");
  assert.ok(request?.init.signal, "provider requests must have a bounded timeout signal");
  assert.equal(request?.init.headers && new Headers(request.init.headers).get("authorization"), "Bearer turn-key-secret");
  assert.deepEqual(JSON.parse(String(request?.init.body)), { ttl: 10800 });
  assert.equal(result.iceServers[0]?.username, "short-lived");
});

test("TURN helper rejects missing secrets and malformed provider responses", async () => {
  await assert.rejects(() => createTurnIceServers({ ...env, TURN_TOKEN: undefined }, async () => {
    throw new Error("fetch should not run");
  }), /TURN_TOKEN/);
  await assert.rejects(() => createTurnIceServers(env, async () => Response.json({ iceServers: [] })), /no ICE servers/);
});

test("SFU requests are scoped to the configured app and keep the app secret in Authorization", async () => {
  let request: { url: string; init: RequestInit } | null = null;
  const response = await cloudflareSfuRequest<{ sessionId: string }>("/sessions/new", {
    method: "POST",
  }, env, async (input, init) => {
    request = { url: String(input), init: init ?? {} };
    return Response.json({ sessionId: "session-1" });
  });
  assert.equal(request?.url, "https://rtc.live.cloudflare.com/v1/apps/app-id/sessions/new");
  assert.equal(new Headers(request?.init.headers).get("authorization"), "Bearer app-secret");
  assert.ok(request?.init.signal, "SFU provider requests must have a bounded timeout signal");
  assert.equal(response.sessionId, "session-1");
});

test("SFU helper rejects path traversal and provider failures without exposing provider bodies", async () => {
  await assert.rejects(() => cloudflareSfuRequest("/../accounts", { method: "GET" }, env, async () => {
    throw new Error("fetch should not run");
  }), /Invalid Realtime API path/);
  await assert.rejects(() => cloudflareSfuRequest("/sessions/new", { method: "POST" }, env, async () =>
    new Response("sensitive provider diagnostic", { status: 500 })
  ), /500/);
});

test("SFU provider failures log HTTP status and redact sensitive response fields", async () => {
  const originalError = console.error;
  const entries: unknown[][] = [];
  console.error = (...args: unknown[]) => { entries.push(args); };
  try {
    await assert.rejects(() => cloudflareSfuRequest("/sessions/new", {
      method: "POST",
    }, env, async () => new Response(JSON.stringify({
      error: "invalid request",
      token: "provider-token-value",
      sessionId: "provider-session-value",
      participantId: "provider-participant-value",
      userIdentifier: "provider-user-value",
      id: "provider-id-value",
      sdp: "private-sdp-value",
      nested: { authorization: "nested-provider-secret" },
      detail: "safe diagnostic",
    }), { status: 422, headers: { "Content-Type": "application/json" } })), /422/);
  } finally {
    console.error = originalError;
  }
  const serialized = JSON.stringify(entries);
  assert.match(serialized, /422/);
  assert.match(serialized, /safe diagnostic/);
  assert.doesNotMatch(serialized, /provider-token-value|provider-session-value|provider-participant-value|provider-user-value|provider-id-value|private-sdp-value|nested-provider-secret/);
  assert.ok(serialized.includes("[redacted]"));
});
