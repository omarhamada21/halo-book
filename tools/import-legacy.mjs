// One-time copy of the legacy (pre-tenancy) database into the new multi-tenant database.
//
// Usage:
//   node tools/import-legacy.mjs --from <old url> --to <new url> [--reset]
// Auth tokens (Turso): FROM_AUTH_TOKEN / TO_AUTH_TOKEN env vars.
//
// The old database is only ever read (SELECT). The new database must already be migrated
// (npm run db:migrate) and empty, unless --reset is passed, which wipes it first.
// Legacy ids are copied verbatim so links, JWT sessions and ids inside answer JSON keep working.
import { createClient } from '@libsql/client';
import crypto from 'crypto';
import { currentVersion, latestVersion } from '../src/db/migrate.js';
import { isInvalidOrCollidedDeviceId } from '../src/lib/deviceId.js';
import { parseAwardedScore } from '../src/lib/score.js';

function parseArgs(argv) {
  const args = { reset: false };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--from') args.from = argv[++i];
    else if (argv[i] === '--to') args.to = argv[++i];
    else if (argv[i] === '--reset') args.reset = true;
  }
  return args;
}

const args = parseArgs(process.argv.slice(2));
if (!args.from || !args.to) {
  console.error('Usage: node tools/import-legacy.mjs --from <old url> --to <new url> [--reset]');
  process.exit(2);
}
if (args.from === args.to) {
  console.error('--from and --to must be different databases.');
  process.exit(2);
}

const src = createClient({ url: args.from, authToken: process.env.FROM_AUTH_TOKEN || '' });
const dst = createClient({ url: args.to, authToken: process.env.TO_AUTH_TOKEN || '' });

const warnings = [];
const skipped = {};
function skip(table, reason) {
  skipped[table] = (skipped[table] || 0) + 1;
  if (skipped[table] <= 5) warnings.push(`skip ${table}: ${reason}`);
}

async function hasTable(client, name) {
  const r = await client.execute({ sql: "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?", args: [name] });
  return r.rows.length > 0;
}

// Network-level failures (connection reset, timeout, oversized response) as opposed to SQL errors
function isNetworkError(err) {
  for (let e = err; e; e = e.cause) {
    if (/fetch failed|ECONNRESET|ETIMEDOUT|EPIPE|socket hang up|UND_ERR|HTTP status 5\d\d/i.test(`${e.code || ''} ${e.message || ''}`)) return true;
  }
  return false;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function progress(text) {
  if (process.stdout.isTTY) process.stdout.write(`\r${text}\x1b[K`);
}

// Reads in pages; a page that fails at the network level is retried smaller, down to one row
async function readAll(table) {
  if (!(await hasTable(src, table))) {
    warnings.push(`legacy table ${table} not found; treated as empty`);
    return [];
  }
  const rows = [];
  let after = -Infinity;
  let pageSize = 200;
  let failures = 0;
  for (;;) {
    let page;
    try {
      page = (await src.execute({
        sql: `SELECT rowid AS __rowid, * FROM ${table} WHERE rowid > ? ORDER BY rowid LIMIT ?`,
        args: [after === -Infinity ? -9007199254740991 : after, pageSize]
      })).rows;
      failures = 0;
    } catch (err) {
      if (!isNetworkError(err)) throw err;
      failures += 1;
      if (pageSize === 1 && failures > 3) throw new Error(`reading ${table} after rowid ${after} keeps failing: ${err.message}`);
      pageSize = Math.max(1, Math.floor(pageSize / 2));
      await sleep(500 * failures);
      continue;
    }
    if (!page.length) break;
    for (const r of page) {
      after = Number(r.__rowid);
      const { __rowid, ...rest } = r;
      rows.push(rest);
    }
    progress(`  reading ${table}: ${rows.length} rows`);
    if (page.length < pageSize) break;
  }
  console.log(`\r  read ${table}: ${rows.length} rows\x1b[K`);
  return rows;
}

const v = (x) => (x === undefined ? null : x);
const nonEmpty = (x) => (x === undefined || x === null || String(x).trim() === '' ? null : x);

// Target tables in dependency order (children last)
const TARGET_TABLES = [
  'orgs', 'users', 'org_members', 'classes', 'enrollments', 'mark_schemes', 'assignments', 'submissions',
  'ai_runs', 'gradings', 'reviews', 'usage_events', 'submission_logs',
  'mcq_tests', 'mcq_questions', 'mcq_attempts',
  'online_tests', 'online_test_sections', 'online_test_questions', 'online_test_attempts'
];

async function prepareTarget() {
  const have = await currentVersion(dst);
  if (have !== latestVersion()) {
    throw new Error(`Target schema is at version ${have}, expected ${latestVersion()}. Run npm run db:migrate against it first.`);
  }
  const counts = await Promise.all(TARGET_TABLES.map(async (t) => Number((await dst.execute(`SELECT COUNT(*) AS c FROM ${t}`)).rows[0].c)));
  const nonEmptyTables = TARGET_TABLES.filter((_, i) => counts[i] > 0);
  if (nonEmptyTables.length && !args.reset) {
    throw new Error(`Target is not empty (${nonEmptyTables.join(', ')}). Re-run with --reset to wipe it first.`);
  }
  if (args.reset) {
    await dst.batch([
      ...[...TARGET_TABLES].reverse().map((t) => `DELETE FROM ${t}`),
      `DELETE FROM sqlite_sequence WHERE name IN (${TARGET_TABLES.map((t) => `'${t}'`).join(',')})`
    ], 'write');
    console.log('Target wiped (--reset).');
  }
}

const MAX_BATCH_ROWS = 100;
const MAX_BATCH_BYTES = 512 * 1024;

function approxBytes(args) {
  let n = 0;
  for (const a of args) n += typeof a === 'string' ? Buffer.byteLength(a) : 16;
  return n;
}

async function tableCount(table) {
  return Number((await dst.execute(`SELECT COUNT(*) AS c FROM ${table}`)).rows[0].c);
}

// Writes in size-capped atomic batches. After a network failure the row count shows
// whether the batch committed, so a retry never inserts it twice.
async function writeBatch(table, statements) {
  const before = await tableCount(table);
  for (let attempt = 1; ; attempt++) {
    try {
      await dst.batch(statements, 'write');
      return;
    } catch (err) {
      if (!isNetworkError(err) || attempt >= 5) throw err;
      await sleep(1000 * attempt);
      const now = await tableCount(table);
      if (now === before + statements.length) return;
      if (now !== before) throw new Error(`${table}: batch partially visible after network error (${before} -> ${now}); re-run with --reset`);
    }
  }
}

async function insertRows(table, rows) {
  if (!rows.length) return;
  const cols = Object.keys(rows[0]);
  const sql = `INSERT INTO ${table} (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`;
  let batch = [];
  let bytes = 0;
  let done = 0;
  const flush = async () => {
    if (!batch.length) return;
    await writeBatch(table, batch);
    done += batch.length;
    progress(`  writing ${table}: ${done}/${rows.length}`);
    batch = [];
    bytes = 0;
  };
  for (const r of rows) {
    const args = cols.map((c) => v(r[c]));
    const size = approxBytes(args);
    if (batch.length && (batch.length >= MAX_BATCH_ROWS || bytes + size > MAX_BATCH_BYTES)) await flush();
    batch.push({ sql, args });
    bytes += size;
  }
  await flush();
  console.log(`\r  wrote ${table}: ${done} rows\x1b[K`);
}

// First submission per (parent, valid device) keeps the device lock; later duplicates stay importable
function makeDeviceLocker() {
  const seen = new Set();
  return (parentId, deviceId) => {
    const clean = deviceId ? String(deviceId).trim() : '';
    if (!clean || isInvalidOrCollidedDeviceId(clean)) return null;
    const key = `${parentId}|${clean}`;
    if (seen.has(key)) return null;
    seen.add(key);
    return clean;
  };
}

async function run() {
  await prepareTarget();
  const expected = {};

  // ---------- users + one private_teacher org each ----------
  const oldUsers = await readAll('users');
  const usernames = new Set();
  const emails = new Set();
  const googleIds = new Set();
  const users = [];
  for (const u of oldUsers) {
    const local = String(u.email || `user${u.id}`).toLowerCase().split('@')[0]
      .replace(/[^a-z0-9._-]+/g, '-').replace(/^[-.]+|[-.]+$/g, '') || `user${u.id}`;
    let username = local;
    if (usernames.has(username)) username = `${local}-${u.id}`;
    usernames.add(username);

    let email = nonEmpty(u.email) ? String(u.email).toLowerCase().trim() : null;
    if (email && emails.has(email)) {
      warnings.push(`user ${u.id}: email ${email} duplicates another user (case-insensitive); email cleared`);
      email = null;
    }
    if (email) emails.add(email);

    let googleId = nonEmpty(u.google_id);
    if (googleId && googleIds.has(googleId)) googleId = null;
    if (googleId) googleIds.add(googleId);

    const role = ['teacher', 'admin', 'root'].includes(u.role) ? u.role : 'teacher';
    if (role !== u.role) warnings.push(`user ${u.id}: unknown role "${u.role}" imported as teacher`);
    const status = ['pending', 'approved', 'rejected'].includes(u.status) ? u.status : 'pending';
    if (status !== u.status) warnings.push(`user ${u.id}: unknown status "${u.status}" imported as pending`);

    users.push({
      id: u.id,
      username,
      email,
      password_hash: u.password && u.password !== 'GOOGLE_AUTH_ACCOUNT' ? u.password : null,
      google_id: googleId,
      full_name: nonEmpty(u.name) || username,
      role,
      status,
      created_at: u.created_at || new Date().toISOString().replace('T', ' ').slice(0, 19)
    });
  }
  await insertRows('users', users);
  expected.users = oldUsers.length;

  const orgOf = new Map();
  const orgs = [];
  const members = [];
  users.forEach((u, i) => {
    const orgId = i + 1;
    orgOf.set(Number(u.id), orgId);
    orgs.push({ id: orgId, name: `${u.full_name}'s Workspace`, type: 'private_teacher', created_at: u.created_at });
    members.push({ org_id: orgId, user_id: u.id, role: 'admin', status: 'active', created_at: u.created_at });
  });
  await insertRows('orgs', orgs);
  await insertRows('org_members', members);
  expected.orgs = orgs.length;
  expected.org_members = members.length;

  // ---------- mark schemes + assignments ----------
  const oldAssignments = await readAll('assignments');
  const schemeIdByKey = new Map();
  const schemes = [];
  const assignments = [];
  const assignmentOrg = new Map();
  const orgByCode = new Map();
  for (const a of oldAssignments) {
    const orgId = orgOf.get(Number(a.teacher_id));
    if (!orgId) { skip('assignments', `assignment ${a.id} has unknown teacher_id ${a.teacher_id}`); continue; }

    const files = nonEmpty(a.scheme_files_json) || '[]';
    const key = crypto.createHash('sha256').update(`${a.teacher_id}\u0000${a.scheme_text || ''}\u0000${files}`).digest('hex');
    let schemeId = schemeIdByKey.get(key);
    if (!schemeId) {
      schemeId = schemes.length + 1;
      schemeIdByKey.set(key, schemeId);
      schemes.push({
        id: schemeId, org_id: orgId, created_by: a.teacher_id, title: a.title || `Scheme ${schemeId}`,
        scheme_text: a.scheme_text || '', scheme_files_json: files, created_at: a.created_at
      });
    }
    assignments.push({
      id: a.id, org_id: orgId, class_id: null, mark_scheme_id: schemeId, created_by: a.teacher_id,
      code: a.code, bundle_code: a.bundle_code, group_title: a.group_title, title: a.title || 'Untitled task',
      due_at: nonEmpty(a.deadline), created_at: a.created_at
    });
    assignmentOrg.set(Number(a.id), orgId);
    orgByCode.set(a.code, orgId);
  }
  await insertRows('mark_schemes', schemes);
  await insertRows('assignments', assignments);
  expected.mark_schemes = schemes.length;
  expected.assignments = oldAssignments.length - (skipped.assignments || 0);

  // ---------- submissions -> submissions + gradings ----------
  const oldSubs = await readAll('submissions');
  const lockSub = makeDeviceLocker();
  const subs = [];
  const gradings = [];
  for (const s of oldSubs) {
    const orgId = assignmentOrg.get(Number(s.assignment_id));
    if (!orgId) { skip('submissions', `submission ${s.id} belongs to missing assignment ${s.assignment_id}`); continue; }
    subs.push({
      id: s.id, org_id: orgId, assignment_id: s.assignment_id, student_id: null,
      guest_name: s.student_name || 'Student', attempt_no: 1, content_text: v(s.essay_text),
      page_count: s.page_count || 1, device_id: nonEmpty(s.device_id), device_lock: lockSub(s.assignment_id, s.device_id),
      ip_address: v(s.ip_address), possible_duplicate: s.possible_duplicate || 0,
      similarity_score: s.similarity_score || 0, similarity_details: v(s.similarity_details),
      status: 'graded', submitted_at: s.created_at
    });
    const scoreDisplay = s.total_score === null || s.total_score === undefined ? null : String(s.total_score);
    const total = parseAwardedScore(scoreDisplay);
    gradings.push({
      org_id: orgId, submission_id: s.id, ai_run_id: null, total_score: total, score_display: scoreDisplay,
      breakdown_text: v(s.category_breakdown), mistakes: v(s.mistakes), weaknesses: v(s.weaknesses),
      needs_review: total === null ? 1 : 0,
      flags: JSON.stringify({ ai_score: s.ai_score || 0, ai_details: s.ai_details || '', web_score: s.web_score || 0 }),
      created_at: s.created_at
    });
  }
  await insertRows('submissions', subs);
  await insertRows('gradings', gradings);
  expected.submissions = oldSubs.length - (skipped.submissions || 0);
  expected.gradings = expected.submissions;

  // ---------- MCQ ----------
  const oldMcqTests = await readAll('mcq_tests');
  const mcqTestOrg = new Map();
  const mcqTests = [];
  for (const t of oldMcqTests) {
    const orgId = orgOf.get(Number(t.teacher_id));
    if (!orgId) { skip('mcq_tests', `mcq test ${t.id} has unknown teacher_id ${t.teacher_id}`); continue; }
    mcqTestOrg.set(Number(t.id), orgId);
    orgByCode.set(t.code, orgId);
    mcqTests.push({
      id: t.id, org_id: orgId, teacher_id: t.teacher_id, title: t.title, audio_path: v(t.audio_path),
      transcript: v(t.transcript), deadline: v(t.deadline), status: v(t.status), code: t.code,
      max_plays: t.max_plays || 0, created_at: t.created_at
    });
  }
  await insertRows('mcq_tests', mcqTests);
  expected.mcq_tests = oldMcqTests.length - (skipped.mcq_tests || 0);

  const oldMcqQuestions = await readAll('mcq_questions');
  const mcqQuestions = [];
  for (const q of oldMcqQuestions) {
    if (!mcqTestOrg.has(Number(q.test_id))) { skip('mcq_questions', `question ${q.id} belongs to missing test ${q.test_id}`); continue; }
    mcqQuestions.push({
      id: q.id, test_id: q.test_id, question_type: q.question_type || 'mcq', question_text: q.question_text,
      options: q.options, correct_index: v(q.correct_index), acceptable_answers: v(q.acceptable_answers),
      points: q.points ?? 1, order_index: q.order_index ?? 0
    });
  }
  await insertRows('mcq_questions', mcqQuestions);
  expected.mcq_questions = oldMcqQuestions.length - (skipped.mcq_questions || 0);

  const oldMcqAttempts = await readAll('mcq_attempts');
  const lockMcq = makeDeviceLocker();
  const mcqAttempts = [];
  for (const at of oldMcqAttempts) {
    const orgId = mcqTestOrg.get(Number(at.test_id));
    if (!orgId) { skip('mcq_attempts', `attempt ${at.id} belongs to missing test ${at.test_id}`); continue; }
    mcqAttempts.push({
      id: at.id, org_id: orgId, test_id: at.test_id, student_id: null, student_name: at.student_name || 'Student',
      device_id: nonEmpty(at.device_id), device_lock: lockMcq(at.test_id, at.device_id), ip_address: v(at.ip_address),
      answers: v(at.answers), score: v(at.score), possible_duplicate: at.possible_duplicate || 0,
      diagnostic_feedback: v(at.diagnostic_feedback), submitted_at: at.submitted_at
    });
  }
  await insertRows('mcq_attempts', mcqAttempts);
  expected.mcq_attempts = oldMcqAttempts.length - (skipped.mcq_attempts || 0);

  // ---------- Online tests ----------
  const oldOnlineTests = await readAll('online_tests');
  const onlineTestOrg = new Map();
  const onlineTests = [];
  for (const t of oldOnlineTests) {
    const orgId = orgOf.get(Number(t.teacher_id));
    if (!orgId) { skip('online_tests', `online test ${t.id} has unknown teacher_id ${t.teacher_id}`); continue; }
    onlineTestOrg.set(Number(t.id), orgId);
    onlineTests.push({
      id: t.id, org_id: orgId, teacher_id: t.teacher_id, title: v(t.title), deadline: v(t.deadline),
      status: v(t.status), code: v(t.code), audio_path: v(t.audio_path), extra_instructions: v(t.extra_instructions),
      created_at: t.created_at || new Date().toISOString().replace('T', ' ').slice(0, 19)
    });
  }
  await insertRows('online_tests', onlineTests);
  expected.online_tests = oldOnlineTests.length - (skipped.online_tests || 0);

  const oldSections = await readAll('online_test_sections');
  const sectionIds = new Set();
  const sections = [];
  for (const s of oldSections) {
    if (!onlineTestOrg.has(Number(s.test_id))) { skip('online_test_sections', `section ${s.id} belongs to missing test ${s.test_id}`); continue; }
    sectionIds.add(Number(s.id));
    sections.push({
      id: s.id, test_id: s.test_id, section_title: v(s.section_title), section_type: v(s.section_type),
      part_number: s.part_number ?? 1, instructions_text: v(s.instructions_text), passage_text: v(s.passage_text),
      transcript: v(s.transcript), order_index: s.order_index ?? 0
    });
  }
  await insertRows('online_test_sections', sections);
  expected.online_test_sections = oldSections.length - (skipped.online_test_sections || 0);

  const oldQuestions = await readAll('online_test_questions');
  const questions = [];
  for (const q of oldQuestions) {
    if (!sectionIds.has(Number(q.section_id))) { skip('online_test_questions', `question ${q.id} belongs to missing section ${q.section_id}`); continue; }
    questions.push({
      id: q.id, section_id: q.section_id, question_type: v(q.question_type), question_text: v(q.question_text),
      options: v(q.options), correct_answer: v(q.correct_answer), min_words: v(q.min_words), max_words: v(q.max_words),
      points: q.points ?? 1, order_index: q.order_index ?? 0, stimulus_image_url: v(q.stimulus_image_url),
      has_visual_options: q.has_visual_options || 0, group_title: v(q.group_title),
      group_instructions: v(q.group_instructions), shared_word_bank: v(q.shared_word_bank), word_bank: v(q.word_bank)
    });
  }
  await insertRows('online_test_questions', questions);
  expected.online_test_questions = oldQuestions.length - (skipped.online_test_questions || 0);

  const oldOnlineAttempts = await readAll('online_test_attempts');
  const lockOnline = makeDeviceLocker();
  const onlineAttempts = [];
  for (const at of oldOnlineAttempts) {
    const orgId = onlineTestOrg.get(Number(at.test_id));
    if (!orgId) { skip('online_test_attempts', `attempt ${at.id} belongs to missing test ${at.test_id}`); continue; }
    onlineAttempts.push({
      id: at.id, org_id: orgId, test_id: at.test_id, student_id: null, student_name: v(at.student_name),
      device_id: nonEmpty(at.device_id), device_lock: lockOnline(at.test_id, at.device_id), ip_address: v(at.ip_address),
      answers: v(at.answers), score: at.score ?? 0, max_score: at.max_score ?? 0, status: v(at.status),
      possible_duplicate: at.possible_duplicate || 0, diagnostic_report: v(at.diagnostic_report),
      termination_reason: at.termination_reason || 'normal', security_violations: v(at.security_violations),
      submitted_at: at.submitted_at || new Date().toISOString().replace('T', ' ').slice(0, 19)
    });
  }
  await insertRows('online_test_attempts', onlineAttempts);
  expected.online_test_attempts = oldOnlineAttempts.length - (skipped.online_test_attempts || 0);

  // ---------- submission logs ----------
  // Org comes from the assignment/test code; logs of already-deleted assignments fall back to a unique teacher name
  const orgsByTeacherName = new Map();
  for (const u of users) {
    const key = String(u.full_name).trim().toLowerCase();
    orgsByTeacherName.set(key, orgsByTeacherName.has(key) ? null : orgOf.get(Number(u.id)));
  }
  const oldLogs = await readAll('submission_logs');
  const logs = [];
  for (const l of oldLogs) {
    const orgId = orgByCode.get(l.assignment_code)
      || orgsByTeacherName.get(String(l.teacher_name || '').trim().toLowerCase());
    if (!orgId) { skip('submission_logs', `log ${l.id} (${l.assignment_code}) has no resolvable org`); continue; }
    logs.push({
      id: l.id, org_id: orgId, student_name: l.student_name || 'Student', assignment_code: v(l.assignment_code),
      assignment_title: v(l.assignment_title), teacher_name: v(l.teacher_name), submitted_at: l.submitted_at
    });
  }
  await insertRows('submission_logs', logs);
  expected.submission_logs = oldLogs.length - (skipped.submission_logs || 0);

  // ---------- verification ----------
  console.log('\nTable                      old   skipped  expected  imported');
  let ok = true;
  const legacyCount = {
    users: oldUsers.length, orgs: '-', org_members: '-', mark_schemes: '-', assignments: oldAssignments.length,
    submissions: oldSubs.length, gradings: '-', mcq_tests: oldMcqTests.length, mcq_questions: oldMcqQuestions.length,
    mcq_attempts: oldMcqAttempts.length, online_tests: oldOnlineTests.length, online_test_sections: oldSections.length,
    online_test_questions: oldQuestions.length, online_test_attempts: oldOnlineAttempts.length, submission_logs: oldLogs.length
  };
  for (const [table, want] of Object.entries(expected)) {
    const got = Number((await dst.execute(`SELECT COUNT(*) AS c FROM ${table}`)).rows[0].c);
    const mark = got === want ? '' : '  <-- MISMATCH';
    if (got !== want) ok = false;
    console.log(`${table.padEnd(24)} ${String(legacyCount[table]).padStart(6)} ${String(skipped[table] || 0).padStart(8)} ${String(want).padStart(9)} ${String(got).padStart(9)}${mark}`);
  }

  const fk = await dst.execute('PRAGMA foreign_key_check');
  if (fk.rows.length) {
    ok = false;
    console.log(`\nForeign key violations: ${fk.rows.length} (first: ${JSON.stringify(fk.rows[0])})`);
  }

  if (warnings.length) {
    console.log('\nWarnings:');
    for (const w of warnings) console.log(`  - ${w}`);
    for (const [t, n] of Object.entries(skipped)) if (n > 5) console.log(`  - ...and ${n - 5} more skipped ${t} rows`);
  }
  console.log(ok ? '\nImport complete.' : '\nImport finished WITH ERRORS (see above).');
  return ok;
}

function describeError(err) {
  const parts = [err.message];
  for (let c = err.cause; c; c = c.cause) parts.push(c.code ? `${c.code}: ${c.message}` : c.message);
  return parts.join(' <- ');
}

// Fails fast with a message that says which database could not be reached and why
async function checkConnection(label, client, url) {
  try {
    await client.execute('SELECT 1');
  } catch (err) {
    throw new Error(`cannot connect to ${label} database (${url}): ${describeError(err)}`);
  }
}

try {
  await checkConnection('--from (old)', src, args.from);
  await checkConnection('--to (new)', dst, args.to);
  const ok = await run();
  process.exit(ok ? 0 : 1);
} catch (err) {
  console.error('Import failed:', describeError(err));
  process.exit(1);
}
