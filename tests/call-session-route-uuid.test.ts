import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const route = readFileSync(new URL("../app/api/calls/[sessionId]/route.ts", import.meta.url), "utf8");
const sfuRoutes = [
  "../app/api/calls/[sessionId]/sfu/route.ts",
  "../app/api/calls/[sessionId]/sfu/tracks/route.ts",
  "../app/api/calls/[sessionId]/sfu/complete/route.ts",
  "../app/api/calls/[sessionId]/sfu/renegotiate/route.ts",
].map((path) => readFileSync(new URL(path, import.meta.url), "utf8"));

test("call action route accepts canonical UUID session IDs", () => {
  const declaration = route.match(/const UUID = (\/[^\n]+\/i);/);
  assert.ok(declaration, "call session UUID validator must be present");
  const expression = declaration[1];
  const validator = new RegExp(expression.slice(1, expression.lastIndexOf("/")), "i");
  const validSessionId = "550e8400-e29b-41d4-a716-446655440000";
  assert.equal(validator.test(validSessionId), true);
  assert.equal(validator.test("550e8400-e29b-41d4-a716-44665544000"), false);
  assert.equal(validator.test("not-a-session-id"), false);
});

test("every SFU endpoint accepts canonical UUID session IDs and rejects malformed IDs", () => {
  const validSessionId = "550e8400-e29b-41d4-a716-446655440000";
  for (const [index, source] of sfuRoutes.entries()) {
    const uuidLine = source.split("\\n").find((line) => line.startsWith("const UUID = "));
    assert.ok(uuidLine, `SFU route ${index + 1} must define a UUID validator`);
    const expression = uuidLine.slice("const UUID = ".length, -1);
    const validator = new RegExp(expression.slice(1, expression.lastIndexOf("/")), "i");
    assert.equal(validator.test(validSessionId), true, `SFU route ${index + 1} must accept canonical UUIDs`);
    assert.equal(validator.test("550e8400-e29b-41d4-a716-44665544000"), false);
    assert.equal(validator.test("not-a-session-id"), false);
  }
});

test("call action route permits answer, decline, cancel and end actions", () => {
  assert.match(route, /!\["active", "rejected", "ended"\]\.includes\(String\(body\.status\)\)/);
  assert.match(route, /joyheart_server_transition_call_session/);
  assert.match(route, /p_session_id: sessionId/);
  assert.match(route, /p_actor_id: user\.id/);
  assert.match(route, /p_status: body\.status/);
});

test("call transition failures produce safe server diagnostics without private identifiers", () => {
  assert.match(route, /transition RPC did not complete/);
  assert.match(route, /code: error\?\.code/);
  assert.match(route, /action: body\.status/);
  assert.doesNotMatch(route, /console\.error\([^\n]*(sessionId|user\.id|body\.sdp)/);
});

const controls = readFileSync(new URL("../components/messaging/LiveCallControls.tsx", import.meta.url), "utf8");

test("incoming answer and decline and outgoing cancel use the protected transition endpoint", () => {
  assert.match(controls, /onClick=\{\(\)=>void transition\("active"\)\}>Answer/);
  assert.match(controls, /onClick=\{\(\)=>void transition\("rejected"\)\}>Decline/);
  assert.match(controls, /onClick=\{\(\)=>void transition\("ended"\)\}>Cancel/);
  assert.match(controls, /await api\("\/api\/calls\/".*?"PATCH",\{status:next\}\)/);
});
