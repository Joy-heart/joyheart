import assert from "node:assert/strict";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { existsSync, readFileSync, statSync } from "node:fs";
import { extname, join } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { chromium, type Page } from "playwright-core";

const require = createRequire(import.meta.url);
const esbuild = require("esbuild");
const root = fileURLToPath(new URL("..", import.meta.url));
const browserDir = join(root, "tests/browser");
const bundlePath = join(browserDir, "harness.js");

function resolveSource(base: string) {
  const candidates = [base, `${base}.ts`, `${base}.tsx`, `${base}.js`, join(base, "index.ts"), join(base, "index.tsx")];
  return candidates.find((candidate) => existsSync(candidate) && statSync(candidate).isFile()) ?? null;
}

async function bundle() {
  await esbuild.build({
    absWorkingDir: root,
    entryPoints: [join(browserDir, "harness.tsx")],
    outfile: bundlePath,
    bundle: true,
    format: "esm",
    platform: "browser",
    jsx: "automatic",
    nodePaths: [join(root, "node_modules"), ...(process.env.NODE_PATH || "").split(process.platform === "win32" ? ";" : ":")].filter((entry) => entry && existsSync(entry)),
    alias: {
      "next/link": join(browserDir, "link.tsx"),
    },
    plugins: [{
      name: "joyheart-at-alias",
      setup(build: { onResolve: (options: { filter: RegExp }, callback: (args: { path: string }) => { path: string } | undefined) => void }) {
        build.onResolve({ filter: /^@\/app\/lib\/supabase\/client$/ }, () => ({ path: join(browserDir, "supabase-mock.ts") }));
        build.onResolve({ filter: /^@\// }, (args: { path: string }) => {
          const resolved = resolveSource(join(root, args.path.slice(2)));
          return resolved ? { path: resolved } : undefined;
        });
      },
    }],
  });
}

function startServer() {
  const types: Record<string, string> = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css" };
  const server = createServer((request, response) => {
    const url = new URL(request.url || "/", "http://127.0.0.1");
    const relative = url.pathname === "/" ? "/tests/browser/index.html" : decodeURIComponent(url.pathname);
    const file = relative === "/harness.js" ? bundlePath : join(root, relative.replace(/^\/+/, ""));
    if (!file.startsWith(root) || !existsSync(file) || !statSync(file).isFile()) {
      response.writeHead(404).end("not found");
      return;
    }
    response.writeHead(200, { "content-type": types[extname(file)] || "text/plain", "cache-control": "no-store" });
    response.end(readFileSync(file));
  });
  return new Promise<{ server: ReturnType<typeof createServer>; port: number }>((resolve) => {
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      if (!address || typeof address === "string") throw new Error("No test server port");
      resolve({ server, port: address.port });
    });
  });
}

async function openPage(port: number, path: string) {
  const browser = await chromium.launch({ headless: true, executablePath: process.env.CHROME_PATH || undefined });
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  const leaked: string[] = [];
  page.on("request", (request) => {
    const url = request.url();
    if (!url.startsWith(`http://127.0.0.1:${port}`) && !url.startsWith("data:")) leaked.push(url);
  });
  await page.goto(`http://127.0.0.1:${port}${path}`, { waitUntil: "networkidle" });
  return { browser, page, leaked };
}

async function answerAll(page: Page) {
  for (const answer of [
    "A thoughtful conversation",
    "Quiet time and recharging",
    "Talk it through calmly",
    "Trust and honesty",
    "Words and encouragement",
    "Slow and intentional",
  ]) {
    await page.getByRole("radio", { name: answer, exact: true }).check();
  }
}

async function fillProfile(page: Page) {
  await page.locator("#profile-display-name").fill("Amina");
  await page.locator("#profile-country").selectOption("KE");
  await page.locator("#profile-region").selectOption("Kisii");
  await page.locator("#profile-city").fill("Kisii");
  await page.locator("#profile-gender").selectOption("Woman");
  await page.locator("#profile-seeking").selectOption("Men");
  await page.getByRole("radio", { name: "Serious relationship", exact: true }).check();
}

async function choosePhoto(page: Page) {
  await page.locator("#profile-photos input[type=file]").setInputFiles({
    name: "amina.jpg",
    mimeType: "image/jpeg",
    buffer: Buffer.from([0xff, 0xd8, 0xff, 0xd9]),
  });
}

test("rendered profile components save, fail, refresh, and move to review", async () => {
  await bundle();
  const { server, port } = await startServer();
  const browser = await chromium.launch({ headless: true, executablePath: process.env.CHROME_PATH || undefined });
  try {
    const success = await browser.newPage({ viewport: { width: 1280, height: 900 } });
    const leaked: string[] = [];
    success.on("request", (request) => {
      const url = request.url();
      if (!url.startsWith(`http://127.0.0.1:${port}`) && !url.startsWith("data:")) leaked.push(url);
    });
    await success.goto(`http://127.0.0.1:${port}/?view=profile`, { waitUntil: "networkidle" });
    await fillProfile(success);
    await success.getByRole("button", { name: "Save profile details" }).click();
    await success.getByText("Next, add a photo.").waitFor();
    await success.waitForFunction(() => window.location.hash === "#profile-photos");
    assert.match(await success.locator("#profile-review").innerText(), /Not yet — Photo uploaded/);
    assert.match(await success.locator("#profile-review").innerText(), /Not yet — Compatibility completed/);
    assert.doesNotMatch(await success.locator("#profile-review").innerText(), /Done — Profile published/);

    await success.reload({ waitUntil: "networkidle" });
    await success.getByText("Not yet — Photo uploaded").waitFor();
    assert.notEqual(new URL(success.url()).hash, "#profile-compatibility");
    assert.notEqual(new URL(success.url()).hash, "#profile-review");

    await choosePhoto(success);
    await success.getByText("waiting for JoyHeart's safety review").waitFor();
    await success.waitForFunction(() => window.location.hash === "#profile-compatibility");
    await success.getByText("Answer all six questions, then save.").waitFor();
    assert.notEqual(new URL(success.url()).hash, "#profile-review");

    await answerAll(success);
    await success.getByRole("button", { name: "Save compatibility settings" }).click();
    await success.getByText("Saved privately to your account.").waitFor();
    await success.waitForFunction(() => window.location.hash === "#profile-review");
    await success.getByRole("region", { name: "Profile completion" }).getByText("Submit profile").waitFor();
    assert.match(await success.locator("#profile-review").innerText(), /does not publish/i);
    const stored = await success.evaluate(() => JSON.parse(sessionStorage.getItem("joyheart-mock-db-v1") || "{}"));
    assert.equal(stored.profile.publication_status, "draft");

    await success.reload({ waitUntil: "networkidle" });
    for (const answer of [
      "A thoughtful conversation",
      "Quiet time and recharging",
      "Talk it through calmly",
      "Trust and honesty",
      "Words and encouragement",
      "Slow and intentional",
    ]) {
      assert.equal(await success.getByRole("radio", { name: answer, exact: true }).isChecked(), true, `${answer} was lost on refresh`);
    }
    assert.match(await success.locator("#profile-review").innerText(), /Done — Compatibility completed/);
    assert.match(await success.locator("#profile-review").innerText(), /Not yet — Profile published/);
    assert.notEqual(new URL(success.url()).hash, "#profile-photos");
    assert.deepEqual(leaked, []);
    await success.close();

    const failedSave = await browser.newPage({ viewport: { width: 390, height: 844 } });
    await failedSave.goto(`http://127.0.0.1:${port}/?view=profile&failProfile=1`, { waitUntil: "networkidle" });
    await fillProfile(failedSave);
    await failedSave.getByRole("button", { name: "Save profile details" }).click();
    await failedSave.getByText("You do not have permission to save this profile.").waitFor();
    assert.equal(await failedSave.getByText("Next, add a photo.").count(), 0);
    assert.equal(new URL(failedSave.url()).hash, "");
    await failedSave.close();

    const failedUpload = await browser.newPage({ viewport: { width: 390, height: 844 } });
    await failedUpload.goto(`http://127.0.0.1:${port}/?view=profile&failUpload=1`, { waitUntil: "networkidle" });
    await fillProfile(failedUpload);
    await failedUpload.getByRole("button", { name: "Save profile details" }).click();
    await failedUpload.waitForFunction(() => window.location.hash === "#profile-photos");
    await choosePhoto(failedUpload);
    await failedUpload.getByText("The photo could not be uploaded.").waitFor();
    assert.equal(await failedUpload.getByText("uploaded privately").count(), 0);
    assert.equal(new URL(failedUpload.url()).hash, "#profile-photos");
    await failedUpload.close();

    const failed = await browser.newPage({ viewport: { width: 390, height: 844 } });
    await failed.goto(`http://127.0.0.1:${port}/?view=profile&failSave=1`, { waitUntil: "networkidle" });
    await answerAll(failed);
    await failed.getByRole("button", { name: "Save compatibility settings" }).click();
    await failed.getByText("We couldn't save your settings. Please try again.").waitFor();
    assert.notEqual(new URL(failed.url()).hash, "#profile-review");
    await failed.reload({ waitUntil: "networkidle" });
    assert.equal(await failed.getByRole("radio", { name: "A thoughtful conversation", exact: true }).isChecked(), false);
    assert.match(await failed.locator("#profile-review").innerText(), /Not yet — Compatibility completed/);
    await failed.close();

    const complete = await browser.newPage({ viewport: { width: 1280, height: 900 } });
    await complete.addInitScript(() => {
      sessionStorage.setItem("joyheart-mock-db-v1", JSON.stringify({
        profile: {
          user_id: "11111111-1111-4111-8111-111111111111",
          display_name: "Amina",
          country: "KE",
          region: "Kisii",
          city: "Kisii",
          bio: "",
          gender: "Woman",
          seeking: "Men",
          relationship_intention: "Serious relationship",
          interests: [],
          publication_status: "published",
        },
        answers: {
          user_id: "11111111-1111-4111-8111-111111111111",
          answers: {
            communication: "A thoughtful conversation",
            weekend: "Quiet time and recharging",
            conflict: "Talk it through calmly",
            values: "Trust and honesty",
            affection: "Words and encouragement",
            pace: "Slow and intentional",
          },
        },
        photos: [{
          user_id: "11111111-1111-4111-8111-111111111111",
          id: "photo-approved",
          storage_path: "own/approved",
          mime_type: "image/webp",
          file_size_bytes: 1200,
          moderation_status: "approved",
          created_at: "2026-12-01T00:00:00.000Z",
        }],
        calls: [],
      }));
    });
    await complete.goto(`http://127.0.0.1:${port}/?view=profile`, { waitUntil: "networkidle" });
    await complete.getByText("Done — Photo approved").waitFor();
    await complete.getByText("Done — Compatibility completed").waitFor();
    await complete.getByRole("button", { name: "Save profile details" }).click();
    await complete.getByText("Changes saved.").waitFor();
    assert.equal(await complete.getByText("Next, add a photo.").count(), 0);
    assert.equal(new URL(complete.url()).hash, "");
    const published = await complete.evaluate(() => JSON.parse(sessionStorage.getItem("joyheart-mock-db-v1") || "{}"));
    assert.equal(published.profile.publication_status, "published");
    await complete.close();
  } finally {
    await browser.close();
    server.close();
  }
});

test("rendered Discovery handles the closed flag, candidates, passes, blocks, and region filters", async () => {
  await bundle();
  const { server, port } = await startServer();
  try {
    const closed = await openPage(port, "/?view=discover&scenario=discovery-closed");
    await closed.page.getByRole("heading", { name: "Discovery is not open yet" }).waitFor();
    assert.equal(await closed.page.getByRole("heading", { name: /Leo|Amina/ }).count(), 0);
    assert.deepEqual(closed.leaked, []);
    await closed.browser.close();

    const open = await openPage(port, "/?view=discover&scenario=discovery-open");
    await open.page.getByRole("heading", { name: "Leo, 31" }).waitFor();
    await open.page.getByRole("button", { name: "Filters" }).click();
    await open.page.getByPlaceholder("Any region").fill("Kisii");
    await open.page.getByRole("heading", { name: "Amina, 29" }).waitFor();
    assert.equal(await open.page.getByRole("heading", { name: "Leo, 31" }).count(), 0);
    await open.page.getByRole("button", { name: "Reset filters" }).click();
    await open.page.getByRole("heading", { name: "Leo, 31" }).waitFor();
    await open.page.getByRole("button", { name: "Pass on Leo" }).click();
    await open.page.getByText("Passed. You won't see this profile again.").waitFor();
    await open.page.getByRole("heading", { name: "Amina, 29" }).waitFor();
    open.page.once("dialog", (dialog) => void dialog.accept());
    await open.page.getByRole("button", { name: "Details for Amina" }).click();
    await open.page.getByRole("button", { name: "Block member" }).click();
    await open.page.getByText("Member blocked. They will not appear in Discovery.").waitFor();
    const calls = await open.page.evaluate(() => (window as unknown as { __joyheartMock: { calls: Array<{ name: string; args?: { p_action?: string; p_target_id?: string } }> } }).__joyheartMock.calls);
    assert.ok(calls.some((call) => call.name === "joyheart_record_interaction" && call.args?.p_action === "pass" && call.args.p_target_id === "22222222-2222-4222-8222-222222222222"));
    assert.ok(calls.some((call) => call.name === "joyheart_block_member" && call.args?.p_target_id === "33333333-3333-4333-8333-333333333333"));
    assert.equal(await open.page.getByRole("heading", { name: "Amina, 29" }).count(), 0);
    assert.deepEqual(open.leaked, []);
    await open.browser.close();
  } finally {
    server.close();
  }
});

test("pending photo keeps draft status and Submit button, then resubmission after approval publishes", async () => {
  await bundle();
  const { server, port } = await startServer();
  const browser = await chromium.launch({ headless: true, executablePath: process.env.CHROME_PATH || undefined });
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
    await page.goto(`http://127.0.0.1:${port}/?view=profile`, { waitUntil: "networkidle" });
    await fillProfile(page);
    await page.getByRole("button", { name: "Save profile details" }).click();
    await page.getByText("Next, add a photo.").waitFor();
    await choosePhoto(page);
    await page.getByText("waiting for JoyHeart's safety review").waitFor();
    await answerAll(page);
    await page.getByRole("button", { name: "Save compatibility settings" }).click();
    await page.getByText("Saved privately to your account.").waitFor();
    await page.waitForFunction(() => window.location.hash === "#profile-review");

    // First submit: photo is pending → notice shown, status stays draft, button remains
    await page.getByRole("button", { name: "Submit profile" }).click();
    await page.getByText("Your photo is still being reviewed.").waitFor();
    const afterPending = await page.evaluate(() => JSON.parse(sessionStorage.getItem("joyheart-mock-db-v1") || "{}"));
    assert.equal(afterPending.profile.publication_status, "draft");
    assert.equal(await page.getByRole("button", { name: "Submit profile" }).count(), 1);

    // Approve the photo in the mock, then resubmit
    await page.evaluate(() => {
      const db = JSON.parse(sessionStorage.getItem("joyheart-mock-db-v1") || "{}");
      if (db.photos && db.photos[0]) db.photos[0].moderation_status = "approved";
      sessionStorage.setItem("joyheart-mock-db-v1", JSON.stringify(db));
    });
    await page.getByRole("button", { name: "Submit profile" }).click();
    await page.getByText("Your profile is published.").waitFor();
    const afterPublish = await page.evaluate(() => JSON.parse(sessionStorage.getItem("joyheart-mock-db-v1") || "{}"));
    assert.equal(afterPublish.profile.publication_status, "published");
    assert.equal(await page.getByRole("button", { name: "Submit profile" }).count(), 0);
    await browser.close();
  } finally {
    server.close();
  }
});

test("not_ready keeps draft status and Submit button visible", async () => {
  await bundle();
  const { server, port } = await startServer();
  const browser = await chromium.launch({ headless: true, executablePath: process.env.CHROME_PATH || undefined });
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
    await page.goto(`http://127.0.0.1:${port}/?view=profile&forceSubmit=not_ready`, { waitUntil: "networkidle" });
    await fillProfile(page);
    await page.getByRole("button", { name: "Save profile details" }).click();
    await page.getByText("Next, add a photo.").waitFor();
    await choosePhoto(page);
    await page.getByText("waiting for JoyHeart's safety review").waitFor();
    await answerAll(page);
    await page.getByRole("button", { name: "Save compatibility settings" }).click();
    await page.getByText("Saved privately to your account.").waitFor();
    await page.waitForFunction(() => window.location.hash === "#profile-review");

    await page.getByRole("button", { name: "Submit profile" }).click();
    await page.getByText("Please check and complete your profile details and compatibility answers").waitFor();
    const stored = await page.evaluate(() => JSON.parse(sessionStorage.getItem("joyheart-mock-db-v1") || "{}"));
    assert.equal(stored.profile.publication_status, "draft");
    assert.equal(await page.getByRole("button", { name: "Submit profile" }).count(), 1);
    await browser.close();
  } finally {
    server.close();
  }
});
