// Genuine two-session Postgres checks for Guided Opening Acts.
// Not part of test:messaging. Run against an empty database:
//   DATABASE_URL=postgresql://postgres@127.0.0.1:54329/opening_concurrent \
//   PSQL=/tmp/pg17/bin/psql node tests/opening-acts-concurrency.mjs
import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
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
const MATCH = "44444444-4444-4444-8444-444444444444";
const CONV = "55555555-5555-4555-8555-555555555555";
const LOW_SECRET = "CONCURRENT_LOW_SECRET_ALPHA";
const HIGH_SECRET = "CONCURRENT_HIGH_SECRET_BETA";
const PAIR = `'${LOW}:${HIGH}'`;

function assert(condition, message) {
  if (!condition) throw new Error(message);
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

async function psqlFile(file) {
  await new Promise((resolveDone, reject) => {
    const child = spawn(psqlBin, [databaseUrl, "-v", "ON_ERROR_STOP=1", "-f", file], { env: process.env, stdio: ["ignore", "pipe", "pipe"] });
    let err = "";
    child.stderr.on("data", (chunk) => { err += chunk.toString(); });
    child.on("exit", (code) => code === 0 ? resolveDone() : reject(new Error(`${file} failed\n${err}`)));
  });
}

async function setup() {
  const security = readFileSync(resolve(root, "supabase/tests/joyheart_opening_acts_security.sql"), "utf8");
  const fixture = security.slice(0, security.indexOf("\\ir "));
  const session = openSession("setup");
  const created = await session.exec(fixture);
  assert(!/ERROR:/.test(created.stderr), created.stderr);
  await session.close();
  await psqlFile(resolve(root, "supabase/migrations/20261218180000_joyheart_guided_opening_acts.sql"));
}

function asUser(id) {
  return `select set_config('request.jwt.claim.sub', '${id}', false);\nset role authenticated;`;
}

async function queryValue(session, sql) {
  const result = await session.exec(`reset role;\n${sql}`);
  assert(!/ERROR:/.test(result.stderr), result.stderr + result.stdout);
  return result.stdout.trim().split("\n").filter(Boolean).at(-1) ?? "";
}

async function waitForCount(session, predicate, expected, label) {
  for (let attempt = 0; attempt < 50; attempt += 1) {
    const value = await queryValue(session, `
      select count(*)::text from pg_stat_activity
      where datname = current_database() and pid <> pg_backend_pid() and state = 'active'
        and wait_event_type = 'Lock' and query ilike ${predicate};
    `);
    if (value === expected) return;
    await new Promise((resolveWait) => setTimeout(resolveWait, 50));
  }
  throw new Error(`timed out waiting for ${label}`);
}

async function main() {
  await setup();
  const admin = openSession("admin");
  const holder = openSession("holder");
  const left = openSession("left");
  const right = openSession("right");

  await holder.exec(`begin;\nselect pg_advisory_xact_lock(hashtextextended(${PAIR}, 481516));`);
  const beginLeft = left.exec(`${asUser(LOW)}\nselect public.joyheart_begin_opening('${CONV}', 'quick_spark');`, 15000);
  const beginRight = right.exec(`${asUser(HIGH)}\nselect public.joyheart_begin_opening('${CONV}', 'deep_dive');`, 15000);
  await waitForCount(admin, "'%joyheart_begin_opening%'", "2", "both opening starts");
  await holder.exec("commit;");
  const began = await Promise.all([beginLeft, beginRight]);
  assert(began.every((result) => !/deadlock detected/i.test(result.stderr + result.stdout)), "begin deadlock");
  const openCount = await queryValue(admin, `select count(*)::text from public.match_openings where match_id = '${MATCH}' and status in ('choosing', 'answering');`);
  assert(openCount === "1", `simultaneous starts left ${openCount} open sessions`);

  const openingId = await queryValue(admin, `select id::text from public.match_openings where match_id = '${MATCH}' and status in ('choosing', 'answering');`);
  const promptId = await queryValue(admin, `select id::text from public.opening_prompts where is_active is true and mode = (select mode from public.match_openings where id = '${openingId}') order by sort_order limit 1;`);
  await left.exec(`${asUser(LOW)}\nselect public.joyheart_choose_opening_prompt('${openingId}', '${promptId}');`);

  await holder.exec(`begin;\nselect pg_advisory_xact_lock(hashtextextended(${PAIR}, 481516));`);
  const saveLeft = left.exec(`${asUser(LOW)}\nselect public.joyheart_save_opening_answer('${openingId}', '${LOW_SECRET}', true);`, 15000);
  const saveRight = right.exec(`${asUser(HIGH)}\nselect public.joyheart_save_opening_answer('${openingId}', '${HIGH_SECRET}', true);`, 15000);
  await waitForCount(admin, "'%joyheart_save_opening_answer%'", "2", "both answer saves");
  await holder.exec("commit;");
  const saved = await Promise.all([saveLeft, saveRight]);
  assert(saved.every((result) => !/ERROR:|deadlock/i.test(result.stderr)), saved.map((result) => result.stderr).join("\n"));
  const bodies = await queryValue(admin, `select string_agg(answer_body, '|' order by answer_body) from public.match_opening_responses where opening_id = '${openingId}';`);
  assert(bodies === `${HIGH_SECRET}|${LOW_SECRET}`, `concurrent saves stored ${bodies}`);

  const hidden = await right.exec(`${asUser(HIGH)}\nselect public.joyheart_opening_state('${CONV}')::text;`);
  assert(hidden.stdout.includes(HIGH_SECRET), "a member could not read their own answer");
  assert(!hidden.stdout.includes(LOW_SECRET), "state returned the partner answer before reveal");
  const hiddenRow = await right.exec(`${asUser(HIGH)}\nselect count(*) from public.match_opening_responses where answer_body = '${LOW_SECRET}';`);
  const hiddenCount = hiddenRow.stdout.trim().split("\n").filter(Boolean).at(-1);
  assert(hiddenCount === "0", `direct query showed the partner answer\n${hiddenRow.stdout}`);

  await holder.exec(`begin;\nselect pg_advisory_xact_lock(hashtextextended(${PAIR}, 481516));`);
  const revealLeft = left.exec(`${asUser(LOW)}\nselect public.joyheart_reveal_opening('${openingId}')::text;`, 15000);
  const revealRight = right.exec(`${asUser(HIGH)}\nselect public.joyheart_reveal_opening('${openingId}')::text;`, 15000);
  await waitForCount(admin, "'%joyheart_reveal_opening%'", "2", "both reveals");
  await holder.exec("commit;");
  const revealed = await Promise.all([revealLeft, revealRight]);
  assert(revealed.every((result) => !/ERROR:|deadlock/i.test(result.stderr)), revealed.map((result) => result.stderr).join("\n"));
  assert(revealed.every((result) => result.stdout.includes(LOW_SECRET) && result.stdout.includes(HIGH_SECRET)), "a successful reveal omitted an answer");
  const revealedRows = await queryValue(admin, `select count(*)::text || ' ' || count(distinct revealed_at)::text from public.match_openings where id = '${openingId}' and status = 'revealed';`);
  assert(revealedRows === "1 1", `simultaneous reveals stored ${revealedRows}`);

  const secondId = (await left.exec(`${asUser(LOW)}\nselect public.joyheart_begin_opening('${CONV}', 'quick_spark');`)).stdout.match(/[0-9a-f-]{36}/gi)?.at(-1);
  assert(secondId, "could not start the race opening");
  const secondPrompt = await queryValue(admin, `select id::text from public.opening_prompts where is_active is true and mode = 'quick_spark' order by sort_order limit 1;`);
  await left.exec(`${asUser(LOW)}\nselect public.joyheart_choose_opening_prompt('${secondId}', '${secondPrompt}');`);
  await left.exec(`${asUser(LOW)}\nselect public.joyheart_save_opening_answer('${secondId}', '${LOW_SECRET}', true);`);
  await right.exec(`${asUser(HIGH)}\nselect public.joyheart_save_opening_answer('${secondId}', '${HIGH_SECRET}', true);`);

  await holder.exec(`
    begin;
    select pg_advisory_xact_lock(hashtextextended(${PAIR}, 481516));
    insert into public.profile_blocks(blocker_id, blocked_id) values ('${LOW}', '${HIGH}') on conflict do nothing;
    update public.profile_matches set status = 'blocked', ended_at = now() where id = '${MATCH}' and status = 'active';
  `);
  const blockedReveal = right.exec(`${asUser(HIGH)}\nselect public.joyheart_reveal_opening('${secondId}')::text;`, 15000);
  await waitForCount(admin, "'%joyheart_reveal_opening%'", "1", "reveal behind a block");
  const holderWaiting = await queryValue(admin, `
    select count(*)::text from pg_stat_activity
    where datname = current_database() and pid <> pg_backend_pid() and state = 'active' and wait_event_type = 'Lock'
      and query ilike '%profile_matches%';
  `);
  assert(holderWaiting === "0", "block transaction waited and could deadlock");
  await holder.exec("commit;");
  const blockedResult = await blockedReveal;
  const blockedText = `${blockedResult.stdout}\n${blockedResult.stderr}`;
  assert(/ERROR:/.test(blockedResult.stderr), `block did not stop reveal\n${blockedText}`);
  assert(!blockedText.includes(LOW_SECRET) && !blockedText.includes(HIGH_SECRET), "block race error included an answer");
  const blockedAt = await queryValue(admin, `select coalesce(revealed_at::text, 'null') from public.match_openings where id = '${secondId}';`);
  assert(blockedAt === "null", `block race set revealed_at to ${blockedAt}`);

  await admin.exec(`
    delete from public.profile_blocks where blocker_id = '${LOW}' and blocked_id = '${HIGH}';
    update public.profile_matches set status = 'active', ended_at = null where id = '${MATCH}';
  `);
  const thirdId = (await left.exec(`${asUser(LOW)}\nselect public.joyheart_begin_opening('${CONV}', 'quick_spark');`)).stdout.match(/[0-9a-f-]{36}/gi)?.at(-1);
  await left.exec(`${asUser(LOW)}\nselect public.joyheart_choose_opening_prompt('${thirdId}', '${secondPrompt}');`);
  await left.exec(`${asUser(LOW)}\nselect public.joyheart_save_opening_answer('${thirdId}', '${LOW_SECRET}', true);`);
  await right.exec(`${asUser(HIGH)}\nselect public.joyheart_save_opening_answer('${thirdId}', '${HIGH_SECRET}', true);`);
  await holder.exec(`
    begin;
    select id from public.profile_matches where id = '${MATCH}' for update;
    update public.profile_matches set status = 'unmatched', ended_at = now() where id = '${MATCH}' and status = 'active';
  `);
  const unmatchedReveal = left.exec(`${asUser(LOW)}\nselect public.joyheart_reveal_opening('${thirdId}')::text;`, 15000);
  await waitForCount(admin, "'%joyheart_reveal_opening%'", "1", "reveal behind an unmatch");
  const unmatchWaiting = await queryValue(admin, `
    select count(*)::text from pg_stat_activity
    where datname = current_database() and state = 'idle in transaction'
      and query ilike '%status = ''unmatched''%';
  `);
  assert(unmatchWaiting === "1", "unmatch transaction was not still holding its lock");
  await holder.exec("commit;");
  const unmatchedResult = await unmatchedReveal;
  const unmatchedText = `${unmatchedResult.stdout}\n${unmatchedResult.stderr}`;
  assert(/ERROR:/.test(unmatchedResult.stderr), `unmatch did not stop reveal\n${unmatchedText}`);
  assert(!unmatchedText.includes(LOW_SECRET) && !unmatchedText.includes(HIGH_SECRET), "unmatch race error included an answer");
  const unmatchedAt = await queryValue(admin, `select coalesce(revealed_at::text, 'null') from public.match_openings where id = '${thirdId}';`);
  assert(unmatchedAt === "null", `unmatch race set revealed_at to ${unmatchedAt}`);
  const messages = await queryValue(admin, `select count(*)::text || ' ' || min(body) from public.messages;`);
  assert(messages === "1 hello", `opening races changed messages: ${messages}`);

  await Promise.all([admin.close(), holder.close(), left.close(), right.close()]);
  console.log("CONCURRENCY_OK");
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
