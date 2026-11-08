// Builds a small legacy-schema database full of edge cases, imports it, and checks the result.
// Run: node tests/integration/test_import_legacy.mjs
import { spawnSync } from 'child_process';
import { createClient } from '@libsql/client';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { runMigrations } from '../../src/db/migrate.js';

const stamp = `${process.pid}-${Date.now()}`;
const oldFile = path.join(os.tmpdir(), `halo-legacy-${stamp}.db`);
const newFile = path.join(os.tmpdir(), `halo-v2-${stamp}.db`);

let failures = 0;
function check(name, cond, detail = '') {
  if (cond) console.log(`  ok   ${name}`);
  else { failures++; console.log(`  FAIL ${name} ${detail}`); }
}

const LEGACY_DDL = `
CREATE TABLE users (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, email TEXT UNIQUE NOT NULL, password TEXT,
  google_id TEXT, status TEXT DEFAULT 'pending', role TEXT DEFAULT 'teacher', created_at DATETIME DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE assignments (id INTEGER PRIMARY KEY AUTOINCREMENT, code TEXT UNIQUE NOT NULL, bundle_code TEXT, group_title TEXT,
  teacher_id INTEGER NOT NULL, title TEXT NOT NULL, deadline TEXT, scheme_text TEXT, scheme_files_json TEXT,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE submissions (id INTEGER PRIMARY KEY AUTOINCREMENT, assignment_id INTEGER NOT NULL, student_name TEXT NOT NULL,
  teacher_name TEXT, device_id TEXT, essay_text TEXT, page_count INTEGER DEFAULT 1, total_score TEXT, category_breakdown TEXT,
  mistakes TEXT, weaknesses TEXT, similarity_score INTEGER DEFAULT 0, similarity_details TEXT, ai_score INTEGER DEFAULT 0,
  ai_details TEXT, web_score INTEGER DEFAULT 0, ip_address TEXT, possible_duplicate INTEGER DEFAULT 0,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE submission_logs (id INTEGER PRIMARY KEY AUTOINCREMENT, student_name TEXT NOT NULL, assignment_code TEXT,
  assignment_title TEXT, teacher_name TEXT, submitted_at DATETIME DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE mcq_tests (id INTEGER PRIMARY KEY AUTOINCREMENT, teacher_id INTEGER NOT NULL, title TEXT NOT NULL, audio_path TEXT,
  transcript TEXT, deadline TEXT, status TEXT DEFAULT 'draft', code TEXT UNIQUE NOT NULL, max_plays INTEGER DEFAULT 0,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE mcq_questions (id INTEGER PRIMARY KEY AUTOINCREMENT, test_id INTEGER NOT NULL, question_type TEXT DEFAULT 'mcq',
  question_text TEXT NOT NULL, options TEXT NOT NULL, correct_index INTEGER, acceptable_answers TEXT, points REAL DEFAULT 1,
  order_index INTEGER DEFAULT 0);
CREATE TABLE mcq_attempts (id INTEGER PRIMARY KEY AUTOINCREMENT, test_id INTEGER NOT NULL, student_name TEXT NOT NULL,
  device_id TEXT, ip_address TEXT, answers TEXT, score REAL DEFAULT 0, possible_duplicate INTEGER DEFAULT 0,
  diagnostic_feedback TEXT, submitted_at DATETIME DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE online_tests (id INTEGER PRIMARY KEY AUTOINCREMENT, teacher_id INTEGER, title TEXT, deadline TEXT,
  status TEXT DEFAULT 'draft', code TEXT UNIQUE, audio_path TEXT, extra_instructions TEXT, created_at TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE online_test_sections (id INTEGER PRIMARY KEY AUTOINCREMENT, test_id INTEGER, section_title TEXT, section_type TEXT,
  part_number INTEGER DEFAULT 1, instructions_text TEXT, passage_text TEXT, transcript TEXT, order_index INTEGER DEFAULT 0);
CREATE TABLE online_test_questions (id INTEGER PRIMARY KEY AUTOINCREMENT, section_id INTEGER, question_type TEXT, question_text TEXT,
  options TEXT, correct_answer TEXT, min_words INTEGER, max_words INTEGER, points REAL DEFAULT 1, order_index INTEGER DEFAULT 0,
  stimulus_image_url TEXT, has_visual_options INTEGER DEFAULT 0, group_title TEXT, group_instructions TEXT, shared_word_bank TEXT,
  word_bank TEXT);
CREATE TABLE online_test_attempts (id INTEGER PRIMARY KEY AUTOINCREMENT, test_id INTEGER, student_name TEXT, device_id TEXT,
  ip_address TEXT, answers TEXT, score REAL DEFAULT 0, max_score REAL DEFAULT 0, status TEXT DEFAULT 'pending_review',
  possible_duplicate INTEGER DEFAULT 0, diagnostic_report TEXT, termination_reason TEXT DEFAULT 'normal', security_violations TEXT,
  submitted_at TEXT DEFAULT CURRENT_TIMESTAMP);
`;

const DEV = 'dev_11111111-2222-4333-8444-555555555555';
const SEED = `
INSERT INTO users (id, name, email, password, google_id, status, role) VALUES
  (1, 'Root Person', 'root@x.com', 'GOOGLE_AUTH_ACCOUNT', 'g-1', 'approved', 'root'),
  (2, 'Teacher Two', 'two@x.com', '$2a$10$hash', '', 'approved', 'teacher'),
  (5, 'Dup Upper', 'Dup@x.com', '$2a$10$hash', NULL, 'weird', 'teacher'),
  (6, 'Dup Lower', 'dup@x.com', '$2a$10$hash', NULL, 'pending', 'teacher');
INSERT INTO assignments (id, code, bundle_code, group_title, teacher_id, title, deadline, scheme_text, scheme_files_json) VALUES
  (10, 'aaaa1111', 'bbbb', 'Bundle', 2, 'Task 1', '2030-01-01T10:00:00.000Z', 'Out of 20', '[]'),
  (11, 'aaaa2222', 'bbbb', 'Bundle', 2, 'Task 2', '2030-01-01T10:00:00.000Z', 'Out of 20', '[]'),
  (12, 'orphan01', NULL, NULL, 99, 'Orphan', NULL, 'x', '[]');
INSERT INTO submissions (id, assignment_id, student_name, device_id, essay_text, total_score, category_breakdown, ai_score, web_score) VALUES
  (100, 10, 'Ali', '${DEV}', 'essay', '15/20', '- A: 15/20', 12, 3),
  (101, 10, 'Ali again', '${DEV}', 'essay 2', '—', '- Structure: 0/6', 0, 0),
  (102, 11, 'Mona', 'short', 'essay 3', '17.5/20', '- A', 0, 0),
  (103, 12, 'Lost', NULL, 'x', '1/2', '-', 0, 0);
INSERT INTO submission_logs (id, student_name, assignment_code, assignment_title, teacher_name) VALUES
  (1, 'Ali', 'aaaa1111', 'Task 1', 'Teacher Two'),
  (2, 'Old', 'deleted01', 'Gone', 'Teacher Two'),
  (3, 'Nobody', 'deleted02', 'Gone', 'Unknown Teacher');
INSERT INTO mcq_tests (id, teacher_id, title, status, code) VALUES (20, 2, 'Listening', 'published', 'mcq00001');
INSERT INTO mcq_questions (id, test_id, question_text, options, correct_index) VALUES (200, 20, 'Q', '["a","b"]', 1);
INSERT INTO mcq_attempts (id, test_id, student_name, device_id, answers, score) VALUES
  (300, 20, 'Ali', '${DEV}', '{"200":1}', 1), (301, 20, 'Ali2', '${DEV}', '{"200":0}', 0);
INSERT INTO online_tests (id, teacher_id, title, code) VALUES (30, 1, 'Online', 'onl001'), (31, 42, 'Orphan', 'onl002');
INSERT INTO online_test_sections (id, test_id, section_title) VALUES (40, 30, 'S1'), (41, 31, 'S2');
INSERT INTO online_test_questions (id, section_id, question_text) VALUES (50, 40, 'Q1'), (51, 41, 'Q2');
INSERT INTO online_test_attempts (id, test_id, student_name, answers) VALUES (60, 30, 'Kid', '[{"question_id":50}]'), (61, 31, 'Kid', '[]');
`;

function runImport(extra = []) {
  return spawnSync('node', ['tools/import-legacy.mjs', '--from', `file:${oldFile}`, '--to', `file:${newFile}`, ...extra], {
    encoding: 'utf8',
    env: { ...process.env, TURSO_DATABASE_URL: `file:${newFile}` }
  });
}

const oldDb = createClient({ url: `file:${oldFile}` });
const newDb = createClient({ url: `file:${newFile}` });
try {
  await oldDb.executeMultiple(LEGACY_DDL + SEED);
  await runMigrations(newDb, () => {});
  const before = fs.readFileSync(oldFile);

  console.log('Import');
  const res = runImport();
  if (res.status !== 0) console.log(res.stdout, res.stderr);
  check('import exits 0', res.status === 0);
  check('old database file is unchanged', Buffer.compare(before, fs.readFileSync(oldFile)) === 0);

  const one = async (sql, args = []) => (await newDb.execute({ sql, args })).rows[0];
  const count = async (table) => Number((await one(`SELECT COUNT(*) AS c FROM ${table}`)).c);

  check('every user gets one private org with an admin membership', (await count('orgs')) === 4 && (await count('org_members')) === 4);
  const root = await one('SELECT * FROM users WHERE id = 1');
  check('google placeholder password becomes NULL', root.password_hash === null && root.google_id === 'g-1');
  check('empty google_id becomes NULL', (await one('SELECT google_id FROM users WHERE id = 2')).google_id === null);
  check('unknown status imported as pending', (await one('SELECT status FROM users WHERE id = 5')).status === 'pending');
  const lower = await one('SELECT email FROM users WHERE id = 6');
  check('case-insensitive duplicate email is cleared on the later user', lower.email === null);
  check('ids are kept', (await one('SELECT title FROM assignments WHERE id = 11')).title === 'Task 2');
  check('identical bundle rubrics share one mark scheme', (await count('mark_schemes')) === 1);
  check('orphan assignment and its submission skipped', (await count('assignments')) === 2 && (await count('submissions')) === 3);
  const s100 = await one('SELECT * FROM submission_results WHERE id = 100');
  check('legacy grade visible through submission_results', s100.total_score === '15/20' && Number(s100.ai_score) === 12 && s100.student_name === 'Ali');
  check('only the first submission per device keeps the lock',
    (await one('SELECT device_lock FROM submissions WHERE id = 100')).device_lock === DEV &&
    (await one('SELECT device_lock FROM submissions WHERE id = 101')).device_lock === null);
  check('unparseable legacy score flagged for review', Number((await one('SELECT needs_review FROM gradings WHERE submission_id = 101')).needs_review) === 1);
  check('decimal score parsed', Number((await one('SELECT total_score FROM gradings WHERE submission_id = 102')).total_score) === 17.5);
  check('logs resolve org by code, then by unique teacher name, else skipped', (await count('submission_logs')) === 2);
  check('MCQ duplicate-device attempts both imported', (await count('mcq_attempts')) === 2);
  check('orphan online test cascade skipped', (await count('online_tests')) === 1 && (await count('online_test_sections')) === 1
    && (await count('online_test_questions')) === 1 && (await count('online_test_attempts')) === 1);
  check('MCQ test belongs to its teacher\'s org',
    Number((await one('SELECT org_id FROM mcq_tests WHERE id = 20')).org_id) === Number((await one('SELECT org_id FROM org_members WHERE user_id = 2')).org_id));

  await newDb.execute("INSERT INTO users (username, full_name) VALUES ('fresh', 'Fresh')");
  check('new ids continue after imported ids', Number((await one("SELECT id FROM users WHERE username = 'fresh'")).id) === 7);

  console.log('Re-runs');
  check('refuses a non-empty target without --reset', runImport().status !== 0);
  const again = runImport(['--reset']);
  check('--reset re-import succeeds', again.status === 0, again.stderr);
} catch (err) {
  failures++;
  console.error('Test crashed:', err);
} finally {
  oldDb.close();
  newDb.close();
  for (const f of [oldFile, newFile]) for (const s of ['', '-wal', '-shm']) fs.rmSync(f + s, { force: true });
}

console.log(failures ? `\n${failures} check(s) failed.` : '\nAll import checks passed.');
process.exit(failures ? 1 : 0);
