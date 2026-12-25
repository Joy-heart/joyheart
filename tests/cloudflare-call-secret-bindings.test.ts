import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

test("Cloudflare Worker declares both encrypted live-calling secrets", async () => {
  const config = await readFile(new URL("../cloudflare.config.ts", import.meta.url), "utf8");

  assert.match(config, /CLOUDFLARE_REALTIME_APP_TOKEN:\s*bindings\.secret\(\)/);
  assert.match(config, /TURN_TOKEN:\s*bindings\.secret\(\)/);

  // Secret values must never be committed as plaintext configuration.
  assert.doesNotMatch(config, /CLOUDFLARE_REALTIME_APP_TOKEN:\s*bindings\.text\(/);
  assert.doesNotMatch(config, /TURN_TOKEN:\s*bindings\.text\(/);
});
