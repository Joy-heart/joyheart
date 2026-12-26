import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const controls = readFileSync(new URL("../components/messaging/LiveCallControls.tsx", import.meta.url), "utf8");

test("call status and error message are not rendered twice", () => {
  assert.match(controls, /communication-disabled[^>]*>\{call\?\.status \?\? "Ready"\}/);
  assert.doesNotMatch(controls, /communication-disabled[^>]*>\{status \|\| call\?\.status/);
});
