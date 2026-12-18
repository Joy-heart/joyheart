// Two-session checks for conversation images. Synthetic members only.
// Applies the fixture, migration, and security SQL, then races pair locks.
import { spawn } from "node:child_process";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const databaseUrl = process.env.DATABASE_URL;
const psqlBin = process.env.PSQL || "psql";
if (!databaseUrl) {
  console.error("DATABASE_URL is required");
  process.exit(1);
}

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const LOW = "11111111-1111-4111-8111-111111111111";
const HIGH = "22222222-2222-4222-8222-222222222222";
const CONV = "55555555-5555-4555-8555-555555555552";
const MATCH = "55555555-5555-4555-8555-555555555551";
const SEED = "55555555-5555-4555-8555-555555555553";
const SHA = "ab".repeat(32);
const PAIR = `'${LOW}:${HIGH}'`;

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

function noPath(text) {
  assert(!/joyheart-conversation-media|joyheart-media-evidence|\.webp|storage_path|object_nonce/i.test(text), `response leaked storage detail\n${text}`);
}

function openSession(label) {
  const child = spawn(psqlBin, [databaseUrl, "-X", "-q", "-A", "-t", "-v", "ON_ERROR_STOP=0"], {
    env: process.env,
    stdio: ["pipe", "pipe", "pipe"],
  });
  let out = "";
  let err = "";
  child.stdout.on("data", (chunk) => { out += chunk.toString(); });
  child.stderr.on("data", (chunk) => { err += chunk.toString(); });
  const exited = new Promise((resolveExit) => child.on("exit", resolveExit));
  return {
    label,
    async exec(sql, timeoutMs = 8000) {
      const marker = `JOY_MARK_${Math.random().toString(16).slice(2)}`;
      const outStart = out.length;
      const errStart = err.length;
      child.stdin.write(`${sql.trim()}\n\\echo ${marker}\n`);
      const deadline = Date.now() + timeoutMs;
      while (Date.now() < deadline) {
        if (out.includes(marker) || err.slice(errStart).includes("FATAL")) break;
        await new Promise((resolveWait) => setTimeout(resolveWait, 25));
      }
      if (!out.includes(marker)) {
        throw new Error(`${label} timed out after ${timeoutMs}ms\n${sql}\n${out.slice(outStart)}\n${err.slice(errStart)}`);
      }
      return { stdout: out.slice(outStart, out.indexOf(marker, outStart)), stderr: err.slice(errStart) };
    },
    close() {
      child.stdin.end();
      return exited;
    },
  };
}

function psqlFile(file) {
  return new Promise((resolveDone) => {
    const child = spawn(psqlBin, [databaseUrl, "-v", "ON_ERROR_STOP=1", "-f", file], { env: process.env, stdio: ["ignore", "pipe", "pipe"] });
    let err = "";
    child.stderr.on("data", (chunk) => { err += chunk.toString(); });
    child.on("exit", (code) => resolveDone({ code, err }));
  });
}

function asUser(id) {
  return `select set_config('request.jwt.claim.sub', '${id}', false);\nset role authenticated;`;
}

async function queryValue(session, sql) {
  const result = await session.exec(`reset role;\n${sql}`);
  assert(!/ERROR:/.test(result.stderr), result.stderr + result.stdout);
  return result.stdout.trim().split("\n").filter(Boolean).at(-1) ?? "";
}

async function waitForValue(session, sql, expected, label) {
  let last = "";
  for (let attempt = 0; attempt < 80; attempt += 1) {
    last = await queryValue(session, sql);
    if (last === expected) return;
    await new Promise((resolveWait) => setTimeout(resolveWait, 50));
  }
  throw new Error(`timed out waiting for ${label}: ${last}`);
}

function uuid(n) {
  return `50000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
}

function lastUuid(text) {
  return text.match(/[0-9a-f-]{36}/gi)?.at(-1) ?? "";
}

async function main() {
  for (const file of [
    "supabase/tests/fixtures/joyheart_conversation_images_fixture.sql",
    "supabase/migrations/20261218190000_joyheart_conversation_images.sql",
    "supabase/tests/joyheart_conversation_images_security.sql",
  ]) {
    const applied = await psqlFile(resolve(root, file));
    assert(applied.code === 0, `${file} failed\n${applied.err}`);
  }

  const admin = openSession("admin");
  const holder = openSession("holder");
  const left = openSession("left");
  const right = openSession("right");
  const deadlocksBefore = await queryValue(admin, `select deadlocks::text from pg_stat_database where datname = current_database();`);
  const published = await queryValue(admin, `
    select count(*)::text from pg_publication_tables
    where pubname = 'supabase_realtime' and tablename = 'conversation_media';
  `);
  assert(published === "0", "conversation_media is in supabase_realtime");

  const key = uuid(1);
  const first = left.exec(`${asUser(LOW)}\nselect public.joyheart_prepare_image_upload('${CONV}', '${key}');`);
  const second = right.exec(`${asUser(LOW)}\nselect public.joyheart_prepare_image_upload('${CONV}', '${key}');`);
  const sameKey = await Promise.all([first, second]);
  assert(sameKey.every((result) => !/ERROR:|deadlock/i.test(result.stderr)), sameKey.map((result) => result.stderr).join("\n"));
  const ids = sameKey.map((result) => lastUuid(result.stdout));
  assert(ids[0] && ids[0] === ids[1], `same member idempotency diverged ${ids.join(" ")}`);

  const other = await right.exec(`${asUser(HIGH)}\nselect public.joyheart_prepare_image_upload('${CONV}', '${key}');`);
  assert(!/ERROR:/.test(other.stderr), other.stderr);
  const otherId = lastUuid(other.stdout);
  assert(otherId && otherId !== ids[0], "another member resumed the upload");

  let quotaError = "";
  for (let n = 10; n < 40; n += 1) {
    const prepared = await left.exec(`${asUser(LOW)}\nselect public.joyheart_prepare_image_upload('${CONV}', '${uuid(n)}');`);
    if (/ERROR:/.test(prepared.stderr)) {
      quotaError = prepared.stderr;
      break;
    }
  }
  assert(/JOYHEART_IMAGE_QUOTA/.test(quotaError), `quota was not enforced\n${quotaError}`);
  noPath(quotaError);
  await admin.exec(`update public.conversation_media set status = 'abandoned', expires_at = now() + interval '1 hour' where status in ('receiving', 'pending');`);

  const pending = await left.exec(`${asUser(LOW)}\nselect public.joyheart_prepare_image_upload('${CONV}', '${uuid(70)}');`);
  const pendingId = lastUuid(pending.stdout);
  assert(pendingId && !/ERROR:/.test(pending.stderr), pending.stderr);
  const completed = await admin.exec(`select public.joyheart_complete_image_upload('${pendingId}', '${LOW}', 128, 32, 32, '${SHA}');`);
  assert(!/ERROR:/.test(completed.stderr), completed.stderr);

  await holder.exec(`begin;\n${asUser(LOW)}\nselect public.joyheart_block_member('${HIGH}');`);
  const blockedCommit = left.exec(`${asUser(LOW)}\nset application_name = 'image-commit';\nselect public.joyheart_commit_image_message('${CONV}', '', array['${pendingId}']::uuid[], null);`, 15000);
  await waitForValue(admin, `
    select count(*)::text from pg_stat_activity
    where datname = current_database() and application_name = 'image-commit'
      and state = 'active' and wait_event_type = 'Lock';
  `, "1", "image commit to wait on the block");
  await holder.exec("commit;");
  const blocked = await blockedCommit;
  const blockedText = `${blocked.stdout}\n${blocked.stderr}`;
  assert(/ERROR:/.test(blocked.stderr), `block did not stop the image\n${blockedText}`);
  assert(!/deadlock/i.test(blockedText), blockedText);
  noPath(blockedText);
  const readyAfterBlock = await queryValue(admin, `select count(*)::text from public.conversation_media where id = '${pendingId}' and status = 'ready';`);
  assert(readyAfterBlock === "0", "a blocked commit stored a ready image");

  await admin.exec(`
    delete from public.profile_blocks;
    update public.profile_matches set status = 'active', ended_at = null where id = '${MATCH}';
  `);
  await holder.exec(`begin;\n${asUser(LOW)}\nselect public.joyheart_unmatch_member('${MATCH}');`);
  const unmatchedPrepare = right.exec(`${asUser(HIGH)}\nset application_name = 'image-prepare';\nselect public.joyheart_prepare_image_upload('${CONV}', '${uuid(71)}');`, 15000);
  await waitForValue(admin, `
    select count(*)::text from pg_stat_activity
    where datname = current_database() and application_name = 'image-prepare'
      and state = 'active' and wait_event_type = 'Lock';
  `, "1", "prepare to wait on the unmatched row");
  const unmatchWaiting = await queryValue(admin, `
    select count(*)::text from pg_stat_activity
    where datname = current_database() and state = 'active' and wait_event_type = 'Lock'
      and query ilike '%joyheart_unmatch_member%';
  `);
  assert(unmatchWaiting === "0", "unmatch waited and could deadlock");
  await holder.exec("commit;");
  const unmatched = await unmatchedPrepare;
  const unmatchedText = `${unmatched.stdout}\n${unmatched.stderr}`;
  assert(/ERROR:/.test(unmatched.stderr), `unmatch did not stop the upload\n${unmatchedText}`);
  assert(!/deadlock/i.test(unmatchedText), unmatchedText);
  noPath(unmatchedText);

  await admin.exec(`update public.profile_matches set status = 'active', ended_at = null where id = '${MATCH}';`);
  await holder.exec(`begin;\nselect pg_advisory_xact_lock(hashtextextended(${PAIR}, 481516));`);
  const editRace = left.exec(`${asUser(LOW)}\nset application_name = 'image-edit';\nselect public.joyheart_edit_message('${SEED}', 'edited after the lock');`, 15000);
  await waitForValue(admin, `
    select count(*)::text from pg_stat_activity
    where datname = current_database() and application_name = 'image-edit'
      and state = 'active' and wait_event = 'advisory';
  `, "1", "edit to wait on the pair lock after its message lock");
  await holder.exec("rollback;");
  const edited = await editRace;
  assert(!/ERROR:|deadlock/i.test(edited.stderr), edited.stderr);
  const editedBody = await queryValue(admin, `select body from public.messages where id = '${SEED}';`);
  assert(editedBody === "edited after the lock", `edit did not finish: ${editedBody}`);

  const tooMany = await left.exec(`${asUser(LOW)}\nselect public.joyheart_commit_image_message('${CONV}', '', array['${uuid(81)}','${uuid(82)}','${uuid(83)}','${uuid(84)}','${uuid(85)}']::uuid[], null);`);
  assert(/JOYHEART_IMAGE_COUNT/.test(tooMany.stderr), tooMany.stderr);
  noPath(tooMany.stderr);
  const emptyText = await left.exec(`${asUser(LOW)}\nselect public.joyheart_send_message('${CONV}', '', null);`);
  assert(/1 and 4000/.test(emptyText.stderr), emptyText.stderr);
  const whitespace = await left.exec(`${asUser(LOW)}\nselect public.joyheart_commit_image_message('${CONV}', '   ', array['${pendingId}']::uuid[], null);`);
  assert(/1 and 4000/.test(whitespace.stderr), whitespace.stderr);

  const captionlessId = lastUuid((await left.exec(`${asUser(LOW)}\nselect public.joyheart_prepare_image_upload('${CONV}', '${uuid(90)}');`)).stdout);
  assert(captionlessId, "captionless prepare failed");
  const captionlessComplete = await admin.exec(`select public.joyheart_complete_image_upload('${captionlessId}', '${LOW}', 64, 8, 8, '${SHA}');`);
  assert(!/ERROR:/.test(captionlessComplete.stderr), captionlessComplete.stderr);
  const captionless = await left.exec(`${asUser(LOW)}\nselect public.joyheart_commit_image_message('${CONV}', '', array['${captionlessId}']::uuid[], null);`);
  assert(!/ERROR:|deadlock/i.test(captionless.stderr), captionless.stderr);
  const captionlessMessage = lastUuid(captionless.stdout);
  const stored = await queryValue(admin, `
    select message.body || '|' || media.status
    from public.messages message
    join public.conversation_media media on media.message_id = message.id
    where message.id = '${captionlessMessage}';
  `);
  assert(stored === "|ready", `captionless image stored ${stored}`);

  const deadlocksAfter = await queryValue(admin, `select deadlocks::text from pg_stat_database where datname = current_database();`);
  assert(deadlocksBefore === deadlocksAfter, `deadlocks increased from ${deadlocksBefore} to ${deadlocksAfter}`);
  await Promise.all([admin.close(), holder.close(), left.close(), right.close()]);
  console.log("CONVERSATION_IMAGES_OK");
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
