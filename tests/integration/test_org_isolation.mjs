// Org isolation checks against a throwaway database. Never touches TURSO_DATABASE_URL from the environment.
// Run: node tests/integration/test_org_isolation.mjs
import { spawn } from 'child_process';
import { createClient } from '@libsql/client';
import fs from 'fs';
import os from 'os';
import path from 'path';
import jwt from 'jsonwebtoken';
import { runMigrations } from '../../src/db/migrate.js';
import { scopedDb } from '../../src/db/scoped.js';

const PORT = '3011';
const BASE = `http://localhost:${PORT}`;
const SECRET = 'org-isolation-test-secret';
const dbFile = path.join(os.tmpdir(), `halo-org-isolation-${process.pid}-${Date.now()}.db`);
const DB_URL = `file:${dbFile}`;

let failures = 0;
function check(name, cond, detail = '') {
  if (cond) console.log(`  ok   ${name}`);
  else { failures++; console.log(`  FAIL ${name} ${detail}`); }
}

const db = createClient({ url: DB_URL });
await runMigrations(db, () => {});

const env = {
  ...process.env,
  TURSO_DATABASE_URL: DB_URL,
  TURSO_AUTH_TOKEN: '',
  JWT_SECRET: SECRET,
  PORT,
  NODE_ENV: 'test',
  GEMINI_API_KEY: 'invalid-key-for-tests'
};
const server = spawn('node', ['server.js'], { env, cwd: process.cwd() });
let serverLog = '';
server.stdout.on('data', (d) => { serverLog += d; });
server.stderr.on('data', (d) => { serverLog += d; });

async function waitForServer() {
  for (let i = 0; i < 50; i++) {
    try { await fetch(`${BASE}/api/auth/config`); return; } catch (_) { await new Promise((r) => setTimeout(r, 200)); }
  }
  throw new Error('server did not start:\n' + serverLog);
}

function tokenFor(id) {
  return jwt.sign({ id }, SECRET, { expiresIn: '1h' });
}

async function api(method, url, { token, org, json, form } = {}) {
  const headers = {};
  if (token) headers.Cookie = `halo_token=${token}`;
  if (org !== undefined) headers['X-Org-Id'] = String(org);
  let body;
  if (json) { headers['Content-Type'] = 'application/json'; body = JSON.stringify(json); }
  if (form) body = form;
  const res = await fetch(`${BASE}${url}`, { method, headers, body, redirect: 'manual' });
  const text = await res.text();
  let data = null;
  try { data = JSON.parse(text); } catch (_) { data = text; }
  return { status: res.status, data, headers: res.headers };
}

async function register(name, email) {
  const res = await api('POST', '/api/auth/register', { json: { name, email, password: 'Passw0rd!x' } });
  const row = (await db.execute({ sql: 'SELECT id FROM users WHERE email = ?', args: [email] })).rows[0];
  const org = (await db.execute({ sql: 'SELECT org_id FROM org_members WHERE user_id = ?', args: [row.id] })).rows[0];
  return { status: res.status, id: Number(row.id), org: Number(org.org_id), token: tokenFor(Number(row.id)) };
}

try {
  await waitForServer();

  console.log('Accounts & orgs');
  const a = await register('Teacher A', 'a@test.dev');
  const b = await register('Teacher B', 'b@test.dev');
  const c = await register('Teacher C', 'c@test.dev');
  check('signup creates a separate org per teacher', a.org !== b.org && b.org !== c.org);
  await db.execute({ sql: "UPDATE users SET status = 'approved' WHERE id IN (?, ?)", args: [a.id, b.id] });

  const me = await api('GET', '/api/auth/me', { token: a.token });
  check('/me lists only the caller\'s org', me.data.orgs.length === 1 && me.data.orgs[0].id === a.org, JSON.stringify(me.data.orgs));

  console.log('Tenant middleware');
  const form = new FormData();
  form.append('tasks', JSON.stringify([{ title: 'Essay 1', schemeText: 'Out of 10' }]));
  const created = await api('POST', '/api/assignments/create-bundle', { token: a.token, org: a.org, form });
  check('member can create in own org', created.status === 200, JSON.stringify(created.data));
  const codeA = created.data.tasks[0].code;

  check('missing X-Org-Id -> 400', (await api('GET', '/api/assignments', { token: a.token })).status === 400);
  check('non-member org -> 403', (await api('GET', '/api/assignments', { token: b.token, org: a.org })).status === 403);
  check('reverse direction -> 403', (await api('GET', '/api/assignments', { token: a.token, org: b.org })).status === 403);
  const listB = await api('GET', '/api/assignments', { token: b.token, org: b.org });
  check('other org sees none of A\'s rows', listB.status === 200 && listB.data.assignments.length === 0);
  check('cross-org lookup by code -> 404',
    (await api('GET', `/api/assignments/${codeA}/submissions`, { token: b.token, org: b.org })).status === 404);
  check('cross-org delete by code -> 404',
    (await api('DELETE', `/api/assignments/${codeA}`, { token: b.token, org: b.org })).status === 404);
  check('pending user -> 403', (await api('GET', '/api/assignments', { token: c.token, org: c.org })).status === 403);

  console.log('Classes & students');
  const cls = await api('POST', '/api/classes', { token: a.token, org: a.org, json: { name: 'Group A' } });
  check('teacher creates class', cls.status === 200 && cls.data.class.join_code);
  const classId = cls.data.class.id;
  check('other org cannot see class enrollments',
    (await api('GET', `/api/classes/${classId}/enrollments`, { token: b.token, org: b.org })).status === 404);

  const student = await api('POST', `/api/classes/${classId}/students`, {
    token: a.token, org: a.org, json: { fullName: 'Sara Student', username: 'sara', password: 'Passw0rd!x' }
  });
  check('teacher creates student account', student.status === 200, JSON.stringify(student.data));
  const login = await api('POST', '/api/auth/login', { json: { username: 'sara', password: 'Passw0rd!x' } });
  check('student logs in by username', login.status === 200 && login.data.user.role === 'student');
  const sToken = tokenFor(student.data.studentId);
  check('student blocked from teacher routes',
    (await api('GET', '/api/assignments', { token: sToken, org: a.org })).status === 403);

  const selfReg = await api('POST', '/api/public/students/register', {
    json: { joinCode: cls.data.class.join_code, fullName: 'Omar', username: 'omar', password: 'Passw0rd!x' }
  });
  check('self-registration with join code is pending approval', selfReg.status === 200 && selfReg.data.pendingApproval === true);

  const classForm = new FormData();
  classForm.append('tasks', JSON.stringify([{ title: 'Class essay', schemeText: 'Out of 5' }]));
  classForm.append('classId', String(classId));
  const classBundle = await api('POST', '/api/assignments/create-bundle', { token: a.token, org: a.org, form: classForm });
  check('bundle linked to own class', classBundle.status === 200);
  const otherForm = new FormData();
  otherForm.append('tasks', JSON.stringify([{ title: 'x' }]));
  otherForm.append('classId', String(classId));
  check('cannot link a bundle to another org\'s class',
    (await api('POST', '/api/assignments/create-bundle', { token: b.token, org: b.org, form: otherForm })).status === 404);
  const sAssignments = await api('GET', '/api/student/assignments', { token: sToken });
  check('enrolled student sees class assignment',
    sAssignments.status === 200 && sAssignments.data.assignments.some((x) => x.title === 'Class essay'));

  console.log('scopedDb guards');
  const scopedB = scopedDb(db, b.org);
  check('update in another org affects 0 rows', (await scopedB.update('classes', classId, { name: 'hijack' })) === 0);
  const scopedA = scopedDb(db, a.org);
  await scopedA.update('classes', classId, { name: 'Renamed', org_id: b.org });
  const after = (await db.execute({ sql: 'SELECT org_id, name FROM classes WHERE id = ?', args: [classId] })).rows[0];
  check('update cannot move a row to another org', Number(after.org_id) === a.org && after.name === 'Renamed');
  let threw = false;
  try { await scopedB.insert('enrollments', { class_id: classId, student_id: student.data.studentId, status: 'active' }); } catch (_) { threw = true; }
  check('insert pointing at another org\'s parent is rejected', threw);
  threw = false;
  try { await scopedA.insert('classes; DROP TABLE users', { name: 'x' }); } catch (_) { threw = true; }
  check('unknown table name is rejected', threw);
  threw = false;
  try { await scopedA.update('classes', classId, { 'name = name, org_id': 1 }); } catch (_) { threw = true; }
  check('unknown column name is rejected', threw);

  console.log('Public submissions');
  const pages = new FormData();
  pages.append('studentName', 'Guest Kid');
  pages.append('deviceId', 'dev_00000000-0000-4000-8000-000000000001');
  pages.append('pages', new Blob(['My essay text about the sea.'], { type: 'text/plain' }), 'essay.txt');
  const sub = await api('POST', `/api/public/submit/${codeA}`, { form: pages });
  check('failed AI grading returns 502 instead of a fake score', sub.status === 502, `${sub.status} ${JSON.stringify(sub.data)}`);
  const subRows = (await db.execute('SELECT COUNT(*) AS c FROM submissions')).rows[0].c;
  check('failed grading leaves no submission (device not locked)', Number(subRows) === 0);
  const run = (await db.execute('SELECT org_id, submission_id, error FROM ai_runs ORDER BY id DESC LIMIT 1')).rows[0];
  check('failed run recorded under the assignment\'s org', run && Number(run.org_id) === a.org && run.submission_id === null && run.error);

  const mcq = await db.execute({
    sql: `INSERT INTO mcq_tests (org_id, teacher_id, title, status, code) VALUES (?, ?, 'Listening 1', 'published', 'MCQTEST1')`,
    args: [a.org, a.id]
  });
  await db.execute({
    sql: `INSERT INTO mcq_questions (test_id, question_text, options, correct_index) VALUES (?, 'Q1', '["a","b"]', 1)`,
    args: [Number(mcq.lastInsertRowid)]
  });
  const mcqBody = { studentName: 'Guest Kid', deviceId: 'dev_00000000-0000-4000-8000-000000000002', answers: {} };
  const first = await api('POST', '/api/public/mcq/MCQTEST1/submit', { json: mcqBody });
  check('public MCQ submit accepted', first.status === 200, JSON.stringify(first.data));
  const attempt = (await db.execute('SELECT org_id FROM mcq_attempts LIMIT 1')).rows[0];
  check('public attempt stamped with the test\'s org', attempt && Number(attempt.org_id) === a.org);
  check('second submit from same device -> 409', (await api('POST', '/api/public/mcq/MCQTEST1/submit', { json: mcqBody })).status === 409);
  const mcqList = await api('GET', '/api/mcq/teacher/tests', { token: b.token, org: b.org });
  check('other org does not see the MCQ test', mcqList.status === 200 && mcqList.data.tests.length === 0);
} catch (err) {
  failures++;
  console.error('Test crashed:', err);
} finally {
  server.kill();
  db.close();
  for (const f of [dbFile, `${dbFile}-wal`, `${dbFile}-shm`]) fs.rmSync(f, { force: true });
}

console.log(failures ? `\n${failures} check(s) failed.` : '\nAll org isolation checks passed.');
process.exit(failures ? 1 : 0);
