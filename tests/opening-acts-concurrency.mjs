// Two-session Postgres checks for Guided Opening Acts.
// Uses the original block function (no advisory lock, no table trigger), proves
// Opening Acts refuses to migrate on top of it, then proves the reconciled
// block, edit, and unmatch functions against separate sessions.
// Not part of test:messaging. Requires DATABASE_URL and psql.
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
  const result = await psqlFileResult(file);
  if (result.code !== 0) throw new Error(`${file} failed\n${result.err}`);
}

function psqlFileResult(file) {
  return new Promise((resolveDone) => {
    const child = spawn(psqlBin, [databaseUrl, "-v", "ON_ERROR_STOP=1", "-f", file], { env: process.env, stdio: ["ignore", "pipe", "pipe"] });
    let err = "";
    child.stderr.on("data", (chunk) => { err += chunk.toString(); });
    child.on("exit", (code) => resolveDone({ code, err }));
  });
}

async function setupFixture() {
  const security = readFileSync(resolve(root, "supabase/tests/joyheart_opening_acts_security.sql"), "utf8");
  const fixture = security.slice(0, security.indexOf("\\ir "));
  const session = openSession("setup");
  const created = await session.exec(fixture, 15000);
  assert(!/ERROR:/.test(created.stderr), created.stderr);
  await session.close();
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

async function waitForCount(session, predicate, expected, label) {
  await waitForValue(session, `
    select count(*)::text from pg_stat_activity
    where datname = current_database() and pid <> pg_backend_pid() and state = 'active'
      and wait_event_type = 'Lock' and query ilike ${predicate};
  `, expected, label);
}

function routine(sql, signature) {
  const marker = `create or replace function ${signature}`;
  const start = sql.toLowerCase().indexOf(marker);
  assert(start >= 0, `missing ${signature}`);
  const next = sql.toLowerCase().indexOf("create or replace function", start + marker.length);
  return sql.slice(start, next === -1 ? undefined : next);
}

function pairState(predicate) {
  return `
    select (
      select count(*) from pg_stat_activity activity
      join pg_locks held on held.pid = activity.pid and held.granted and held.locktype = 'advisory'
      where activity.datname = current_database() and activity.pid <> pg_backend_pid()
        and activity.query ilike ${predicate}
    )::text || ' ' || (
      select count(*) from pg_stat_activity activity
      where activity.datname = current_database() and activity.pid <> pg_backend_pid()
        and activity.state = 'active' and activity.wait_event_type = 'Lock'
        and activity.query ilike ${predicate}
    )::text || ' ' || (
      select count(*) from pg_stat_activity activity
      where activity.datname = current_database() and activity.pid <> pg_backend_pid()
        and activity.state = 'active' and activity.wait_event = 'advisory'
        and activity.query ilike ${predicate}
    )::text;
  `;
}

async function cancelActive(session, predicate) {
  return queryValue(session, `
    select count(*)::text from (
      select pg_cancel_backend(activity.pid)
      from pg_stat_activity activity
      where activity.datname = current_database()
        and activity.pid <> pg_backend_pid()
        and activity.state = 'active'
        and activity.query ilike ${predicate}
    ) cancelled;
  `);
}

async function main() {
  await setupFixture();
  const admin = openSession("admin");
  const holder = openSession("holder");
  const left = openSession("left");
  const right = openSession("right");
  const original = readFileSync(resolve(root, "supabase/migrations/20261109100000_joyheart_matching_and_messaging.sql"), "utf8");
  const openingMigration = resolve(root, "supabase/migrations/20261218180000_joyheart_guided_opening_acts.sql");
  const reconcileMigration = resolve(root, "supabase/migrations/20261218170000_joyheart_pair_lock_reconcile.sql");

  async function installProductionShape() {
    const installed = await admin.exec(`
      ${routine(original, "private.joyheart_block_member(p_target_id uuid)")}
      alter function private.joyheart_block_member(uuid) owner to postgres;
      revoke all on function private.joyheart_block_member(uuid) from public, anon;
      grant execute on function private.joyheart_block_member(uuid) to authenticated;
      create or replace function public.joyheart_block_member(p_target_id uuid)
      returns void language sql security invoker set search_path = '' as $$ select private.joyheart_block_member(p_target_id); $$;
      revoke all on function public.joyheart_block_member(uuid) from public, anon;
      grant execute on function public.joyheart_block_member(uuid) to authenticated;
      ${routine(original, "private.joyheart_unmatch_member(p_match_id uuid)")}
      alter function private.joyheart_unmatch_member(uuid) owner to postgres;
      revoke all on function private.joyheart_unmatch_member(uuid) from public, anon;
      grant execute on function private.joyheart_unmatch_member(uuid) to authenticated;
      create or replace function public.joyheart_unmatch_member(p_match_id uuid)
      returns void language sql security invoker set search_path = '' as $$ select private.joyheart_unmatch_member(p_match_id); $$;
      revoke all on function public.joyheart_unmatch_member(uuid) from public, anon;
      grant execute on function public.joyheart_unmatch_member(uuid) to authenticated;
    `, 15000);
    assert(!/ERROR:/.test(installed.stderr), installed.stderr);
  }

  await installProductionShape();
  const shape = await queryValue(admin, `
    select case
      when pg_get_functiondef('private.joyheart_block_member(uuid)'::regprocedure) ilike '%pg_advisory%'
        or pg_get_functiondef('private.joyheart_block_member(uuid)'::regprocedure) ilike '%481516%'
      then 'has-lock' else 'production-shape' end;
  `);
  assert(shape === "production-shape", `original block was not the production shape: ${shape}`);
  const blockedMigration = await psqlFileResult(openingMigration);
  assert(blockedMigration.code !== 0 && /missing the pair advisory lock/.test(blockedMigration.err), blockedMigration.err);
  await admin.exec(`
    drop function if exists public.joyheart_block_member(uuid);
    drop function if exists private.joyheart_block_member(uuid);
  `);
  await psqlFile(openingMigration);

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
  await installProductionShape();
  const triggers = await queryValue(admin, `
    select count(*)::text from pg_trigger
    where not tgisinternal
      and tgrelid in ('public.profile_blocks'::regclass, 'public.profile_matches'::regclass);
  `);
  assert(triggers === "0", "profile tables grew a lock trigger");
  const deadlocksBefore = await queryValue(admin, `select deadlocks::text from pg_stat_database where datname = current_database();`);

  await holder.exec(`begin;\nselect id from public.profile_matches where id = '${MATCH}' for update;`);
  const oldBlock = right.exec(`${asUser(LOW)}\nselect public.joyheart_block_member('${HIGH}');`, 15000);
  await waitForValue(admin, pairState("'%joyheart_block_member%'"), "0 1 0", "production-shaped block to wait without the pair lock");
  const oldReveal = left.exec(`${asUser(HIGH)}\nselect public.joyheart_reveal_opening('${secondId}')::text;`, 15000);
  await waitForValue(admin, pairState("'%joyheart_reveal_opening%'"), "1 1 0", "reveal to obtain the pair lock while the old block is in progress");
  await cancelActive(admin, "'%joyheart_block_member%'");
  await cancelActive(admin, "'%joyheart_reveal_opening%'");
  await Promise.all([oldBlock, oldReveal]);
  await holder.exec("rollback;");
  const probedAt = await queryValue(admin, `select coalesce(revealed_at::text, 'null') from public.match_openings where id = '${secondId}';`);
  assert(probedAt === "null", `the lock-gap probe revealed the opening: ${probedAt}`);
  const probedBlocks = await queryValue(admin, `select count(*)::text from public.profile_blocks where blocker_id = '${LOW}' and blocked_id = '${HIGH}';`);
  assert(probedBlocks === "0", "cancelled production-shaped block still committed");

  await psqlFile(reconcileMigration);
  const upgraded = await queryValue(admin, `
    select case
      when position('pg_advisory_xact_lock' in lower(pg_get_functiondef('private.joyheart_block_member(uuid)'::regprocedure)))
        between 1 and position('insert into public.profile_blocks' in lower(pg_get_functiondef('private.joyheart_block_member(uuid)'::regprocedure))) - 1
      then 'locked' else 'unlocked' end;
  `);
  assert(upgraded === "locked", `reconciled block did not lock before insert: ${upgraded}`);

  await holder.exec(`begin;\nselect id from public.profile_matches where id = '${MATCH}' for update;`);
  const liveBlock = right.exec(`${asUser(LOW)}\nselect public.joyheart_block_member('${HIGH}');`, 15000);
  await waitForValue(admin, pairState("'%joyheart_block_member%'"), "1 1 0", "reconciled block to hold the pair lock");
  const blockedReveal = left.exec(`${asUser(HIGH)}\nselect public.joyheart_reveal_opening('${secondId}')::text;`, 15000);
  await waitForValue(admin, pairState("'%joyheart_reveal_opening%'"), "0 1 1", "reveal to wait for the block pair lock");
  await holder.exec("commit;");
  const liveBlockResult = await liveBlock;
  const blockedResult = await blockedReveal;
  assert(!/ERROR:|deadlock/i.test(liveBlockResult.stderr), liveBlockResult.stderr);
  const blockedText = `${blockedResult.stdout}\n${blockedResult.stderr}`;
  assert(/ERROR:/.test(blockedResult.stderr), `block did not stop reveal\n${blockedText}`);
  assert(!/deadlock/i.test(blockedText), blockedText);
  assert(!blockedText.includes(LOW_SECRET) && !blockedText.includes(HIGH_SECRET), "block race error included an answer");
  const blockedAt = await queryValue(admin, `select coalesce(revealed_at::text, 'null') from public.match_openings where id = '${secondId}';`);
  assert(blockedAt === "null", `block race set revealed_at to ${blockedAt}`);

  await admin.exec(`
    delete from public.profile_blocks where blocker_id = '${LOW}' and blocked_id = '${HIGH}';
    update public.profile_matches set status = 'active', ended_at = null where id = '${MATCH}';
    alter table public.messages add column if not exists deleted_at timestamptz;
    alter table public.messages add column if not exists edited_at timestamptz;
    create table if not exists private.joyheart_message_revisions (
      id uuid primary key default gen_random_uuid(),
      message_id uuid not null,
      conversation_id uuid not null,
      editor_id uuid not null,
      previous_body text not null,
      revised_at timestamptz not null default pg_catalog.now()
    );
  `);
  await holder.exec(`begin;\nselect id from public.profile_matches where id = '${MATCH}' for update;`);
  const editRace = left.exec(`${asUser(LOW)}\nselect public.joyheart_edit_message('66666666-6666-4666-8666-666666666666', 'edited during the lock');`, 15000);
  await waitForValue(admin, pairState("'%joyheart_edit_message%'"), "1 1 0", "edit to hold the pair lock before the match row");
  const editReveal = right.exec(`${asUser(HIGH)}\nselect public.joyheart_reveal_opening('${secondId}')::text;`, 15000);
  await waitForValue(admin, pairState("'%joyheart_reveal_opening%'"), "0 1 1", "reveal to wait for the edit pair lock");
  await cancelActive(admin, "'%joyheart_edit_message%'");
  await cancelActive(admin, "'%joyheart_reveal_opening%'");
  await Promise.all([editRace, editReveal]);
  await holder.exec("rollback;");
  const editedBody = await queryValue(admin, `select body from public.messages where id = '66666666-6666-4666-8666-666666666666';`);
  assert(editedBody === "hello", `edit race changed the message: ${editedBody}`);
  const editRevealed = await queryValue(admin, `select coalesce(revealed_at::text, 'null') from public.match_openings where id = '${secondId}';`);
  assert(editRevealed === "null", `edit race revealed the opening: ${editRevealed}`);

  await holder.exec(`begin;\n${asUser(LOW)}\nselect public.joyheart_unmatch_member('${MATCH}');`);
  await waitForValue(admin, `
    select count(*)::text from pg_stat_activity
    where datname = current_database() and state = 'idle in transaction'
      and query ilike '%joyheart_unmatch_member%';
  `, "1", "unmatch transaction to keep holding the match row");
  const unmatchedReveal = right.exec(`${asUser(HIGH)}\nselect public.joyheart_reveal_opening('${secondId}')::text;`, 15000);
  await waitForValue(admin, pairState("'%joyheart_reveal_opening%'"), "1 1 0", "reveal to wait on the unmatched match row");
  const unmatchWaiting = await queryValue(admin, `
    select count(*)::text from pg_stat_activity
    where datname = current_database() and state = 'active' and wait_event_type = 'Lock'
      and query ilike '%joyheart_unmatch_member%';
  `);
  assert(unmatchWaiting === "0", "unmatch waited on the reveal and could deadlock");
  await holder.exec("commit;");
  const unmatchedResult = await unmatchedReveal;
  const unmatchedText = `${unmatchedResult.stdout}\n${unmatchedResult.stderr}`;
  assert(/ERROR:/.test(unmatchedResult.stderr), `unmatch did not stop reveal\n${unmatchedText}`);
  assert(!/deadlock/i.test(unmatchedText), unmatchedText);
  assert(!unmatchedText.includes(LOW_SECRET) && !unmatchedText.includes(HIGH_SECRET), "unmatch race error included an answer");
  const unmatchedAt = await queryValue(admin, `select coalesce(revealed_at::text, 'null') from public.match_openings where id = '${secondId}';`);
  assert(unmatchedAt === "null", `unmatch race set revealed_at to ${unmatchedAt}`);
  const deadlocksAfter = await queryValue(admin, `select deadlocks::text from pg_stat_database where datname = current_database();`);
  assert(deadlocksBefore === deadlocksAfter, `deadlocks increased from ${deadlocksBefore} to ${deadlocksAfter}`);
  const messages = await queryValue(admin, `select count(*)::text || ' ' || min(body) from public.messages;`);
  assert(messages === "1 hello", `opening races changed messages: ${messages}`);

  await Promise.all([admin.close(), holder.close(), left.close(), right.close()]);
  console.log("CONCURRENCY_OK");
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
