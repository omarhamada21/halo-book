-- Multi-tenant schema (v1). Integer ids are kept so legacy rows import with their original ids.

-- ============ Tenancy & users ============

CREATE TABLE orgs (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  name        TEXT NOT NULL,
  type        TEXT NOT NULL CHECK (type IN ('school','center','private_teacher')),
  plan        TEXT NOT NULL DEFAULT 'free',
  created_at  TEXT NOT NULL DEFAULT (datetime('now')),
  deleted_at  TEXT
);

-- role/status are platform-wide; per-org permissions live in org_members.role
CREATE TABLE users (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  username       TEXT NOT NULL UNIQUE COLLATE NOCASE,
  email          TEXT UNIQUE COLLATE NOCASE,
  password_hash  TEXT,
  google_id      TEXT UNIQUE,
  full_name      TEXT NOT NULL,
  role           TEXT NOT NULL DEFAULT 'teacher' CHECK (role IN ('teacher','admin','root','student')),
  status         TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected')),
  created_at     TEXT NOT NULL DEFAULT (datetime('now')),
  deleted_at     TEXT
);

CREATE TABLE org_members (
  org_id     INTEGER NOT NULL REFERENCES orgs(id),
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role       TEXT NOT NULL CHECK (role IN ('admin','teacher','student')),
  status     TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','pending','removed')),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (org_id, user_id)
);
CREATE INDEX idx_org_members_user ON org_members(user_id);

-- ============ Classes & enrollment ============

CREATE TABLE classes (
  id                INTEGER PRIMARY KEY AUTOINCREMENT,
  org_id            INTEGER NOT NULL REFERENCES orgs(id),
  teacher_id        INTEGER NOT NULL REFERENCES users(id),
  name              TEXT NOT NULL,
  subject           TEXT,
  join_code         TEXT UNIQUE,
  requires_approval INTEGER NOT NULL DEFAULT 1,
  created_at        TEXT NOT NULL DEFAULT (datetime('now')),
  archived_at       TEXT
);
CREATE INDEX idx_classes_org ON classes(org_id);

CREATE TABLE enrollments (
  class_id    INTEGER NOT NULL REFERENCES classes(id) ON DELETE CASCADE,
  student_id  INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  org_id      INTEGER NOT NULL REFERENCES orgs(id),
  status      TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','active','removed')),
  joined_at   TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (class_id, student_id)
);
CREATE INDEX idx_enrollments_student ON enrollments(student_id);
CREATE INDEX idx_enrollments_org ON enrollments(org_id);

-- ============ Mark schemes (versioned: never edit in place) ============

CREATE TABLE mark_schemes (
  id                INTEGER PRIMARY KEY AUTOINCREMENT,
  org_id            INTEGER NOT NULL REFERENCES orgs(id),
  created_by        INTEGER NOT NULL REFERENCES users(id),
  title             TEXT NOT NULL,
  version           INTEGER NOT NULL DEFAULT 1,
  max_score         REAL,
  criteria          TEXT,                       -- JSON: [{id, name, max, descriptors}]
  scheme_text       TEXT,                       -- free-text rubric (incl. text extracted from uploads)
  scheme_files_json TEXT,                       -- JSON: Gemini inlineData parts for scanned rubrics
  source_file       TEXT,
  created_at        TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX idx_mark_schemes_org ON mark_schemes(org_id);

-- ============ Assignments & submissions ============

CREATE TABLE assignments (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  org_id         INTEGER NOT NULL REFERENCES orgs(id),
  class_id       INTEGER REFERENCES classes(id) ON DELETE SET NULL,  -- NULL = share-link only
  mark_scheme_id INTEGER NOT NULL REFERENCES mark_schemes(id),
  created_by     INTEGER NOT NULL REFERENCES users(id),
  code           TEXT NOT NULL UNIQUE,
  bundle_code    TEXT,
  group_title    TEXT,
  title          TEXT NOT NULL,
  instructions   TEXT,
  due_at         TEXT,
  max_attempts   INTEGER NOT NULL DEFAULT 1,
  release_mode   TEXT NOT NULL DEFAULT 'after_review'
                 CHECK (release_mode IN ('immediate','after_review')),
  created_at     TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX idx_assignments_org ON assignments(org_id, created_by);
CREATE INDEX idx_assignments_class ON assignments(class_id);
CREATE INDEX idx_assignments_bundle ON assignments(bundle_code);

CREATE TABLE submissions (
  id                 INTEGER PRIMARY KEY AUTOINCREMENT,
  org_id             INTEGER NOT NULL REFERENCES orgs(id),
  assignment_id      INTEGER NOT NULL REFERENCES assignments(id) ON DELETE CASCADE,
  student_id         INTEGER REFERENCES users(id) ON DELETE SET NULL,  -- NULL = guest via share link
  guest_name         TEXT,
  attempt_no         INTEGER NOT NULL DEFAULT 1,
  content_text       TEXT,
  file_ref           TEXT,
  page_count         INTEGER NOT NULL DEFAULT 1,
  device_id          TEXT,
  device_lock        TEXT,                      -- set only for valid device ids; enforces one submission per device
  ip_address         TEXT,
  possible_duplicate INTEGER NOT NULL DEFAULT 0,
  similarity_score   INTEGER NOT NULL DEFAULT 0,
  similarity_details TEXT,
  status             TEXT NOT NULL DEFAULT 'queued'
                     CHECK (status IN ('queued','grading','graded','needs_review','reviewed','failed')),
  submitted_at       TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (assignment_id, student_id, attempt_no)
);
CREATE INDEX idx_submissions_assignment ON submissions(assignment_id);
CREATE INDEX idx_submissions_student ON submissions(student_id);
CREATE INDEX idx_submissions_status ON submissions(org_id, status);
CREATE UNIQUE INDEX uq_submissions_device ON submissions(assignment_id, device_lock) WHERE device_lock IS NOT NULL;

-- ============ AI grading, audit & review ============

CREATE TABLE ai_runs (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  org_id         INTEGER NOT NULL REFERENCES orgs(id),
  submission_id  INTEGER REFERENCES submissions(id) ON DELETE SET NULL,  -- NULL when the submission was rolled back
  model          TEXT NOT NULL,
  prompt_version TEXT NOT NULL,
  prompt         TEXT NOT NULL,                 -- instruction text only; inline file data is not stored
  response       TEXT,
  error          TEXT,
  input_tokens   INTEGER,
  output_tokens  INTEGER,
  cost_usd       REAL,
  latency_ms     INTEGER,
  created_at     TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX idx_ai_runs_submission ON ai_runs(submission_id);
CREATE INDEX idx_ai_runs_org ON ai_runs(org_id, created_at);

CREATE TABLE gradings (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  org_id          INTEGER NOT NULL REFERENCES orgs(id),
  submission_id   INTEGER NOT NULL REFERENCES submissions(id) ON DELETE CASCADE,
  ai_run_id       INTEGER REFERENCES ai_runs(id) ON DELETE SET NULL,  -- NULL for imported legacy grades
  total_score     REAL,
  score_display   TEXT,                         -- e.g. "18/24"
  criteria_scores TEXT,                         -- JSON: [{criterion_id, score, evidence, feedback}]
  breakdown_text  TEXT,                         -- "- Structure: 4/6" lines
  mistakes        TEXT,
  weaknesses      TEXT,
  feedback        TEXT,
  confidence      REAL,
  needs_review    INTEGER NOT NULL DEFAULT 0,
  flags           TEXT,                         -- JSON: {ai_score, ai_details, web_score, ...}
  created_at      TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX idx_gradings_submission ON gradings(submission_id);

CREATE TABLE reviews (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  org_id          INTEGER NOT NULL REFERENCES orgs(id),
  grading_id      INTEGER NOT NULL REFERENCES gradings(id) ON DELETE CASCADE,
  teacher_id      INTEGER NOT NULL REFERENCES users(id),
  final_score     REAL,
  score_display   TEXT,
  criteria_scores TEXT,
  breakdown_text  TEXT,
  mistakes        TEXT,
  weaknesses      TEXT,
  comment         TEXT,
  released_at     TEXT,
  created_at      TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX idx_reviews_grading ON reviews(grading_id);

CREATE TABLE usage_events (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  org_id     INTEGER NOT NULL REFERENCES orgs(id),
  kind       TEXT NOT NULL,
  quantity   INTEGER NOT NULL DEFAULT 1,
  cost_usd   REAL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX idx_usage_org_time ON usage_events(org_id, created_at);

CREATE TABLE submission_logs (
  id               INTEGER PRIMARY KEY AUTOINCREMENT,
  org_id           INTEGER NOT NULL REFERENCES orgs(id),
  student_name     TEXT NOT NULL,
  assignment_code  TEXT,
  assignment_title TEXT,
  teacher_name     TEXT,
  submitted_at     TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX idx_submission_logs_code ON submission_logs(org_id, assignment_code);

-- Latest grading overlaid with the latest teacher review, in the legacy flat shape the UI reads.
CREATE VIEW submission_results AS
SELECT
  s.id, s.org_id, s.assignment_id, s.student_id, s.status,
  COALESCE(su.full_name, s.guest_name) AS student_name,
  t.full_name AS teacher_name,
  s.device_id, s.ip_address, s.page_count, s.possible_duplicate,
  s.similarity_score, s.similarity_details,
  s.content_text AS essay_text,
  s.submitted_at AS created_at,
  g.id AS grading_id,
  r.id AS review_id,
  COALESCE(r.score_display, g.score_display) AS total_score,
  COALESCE(r.breakdown_text, g.breakdown_text) AS category_breakdown,
  COALESCE(r.mistakes, g.mistakes) AS mistakes,
  COALESCE(r.weaknesses, g.weaknesses) AS weaknesses,
  COALESCE(json_extract(g.flags, '$.ai_score'), 0) AS ai_score,
  json_extract(g.flags, '$.ai_details') AS ai_details,
  COALESCE(json_extract(g.flags, '$.web_score'), 0) AS web_score
FROM submissions s
JOIN assignments a ON a.id = s.assignment_id
LEFT JOIN users su ON su.id = s.student_id
LEFT JOIN users t ON t.id = a.created_by
LEFT JOIN gradings g ON g.id = (SELECT MAX(id) FROM gradings WHERE submission_id = s.id)
LEFT JOIN reviews r ON r.id = (SELECT MAX(id) FROM reviews WHERE grading_id = g.id);

-- ============ Listening (MCQ) tests ============

CREATE TABLE mcq_tests (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  org_id     INTEGER NOT NULL REFERENCES orgs(id),
  teacher_id INTEGER NOT NULL REFERENCES users(id),
  title      TEXT NOT NULL,
  audio_path TEXT,
  transcript TEXT,
  deadline   TEXT,
  status     TEXT DEFAULT 'draft',
  code       TEXT UNIQUE NOT NULL,
  max_plays  INTEGER DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX idx_mcq_tests_org ON mcq_tests(org_id, teacher_id);

CREATE TABLE mcq_questions (
  id                 INTEGER PRIMARY KEY AUTOINCREMENT,
  test_id            INTEGER NOT NULL REFERENCES mcq_tests(id) ON DELETE CASCADE,
  question_type      TEXT DEFAULT 'mcq',
  question_text      TEXT NOT NULL,
  options            TEXT NOT NULL,
  correct_index      INTEGER,
  acceptable_answers TEXT,
  points             REAL DEFAULT 1,
  order_index        INTEGER DEFAULT 0
);
CREATE INDEX idx_mcq_questions_test ON mcq_questions(test_id);

CREATE TABLE mcq_attempts (
  id                  INTEGER PRIMARY KEY AUTOINCREMENT,
  org_id              INTEGER NOT NULL REFERENCES orgs(id),
  test_id             INTEGER NOT NULL REFERENCES mcq_tests(id) ON DELETE CASCADE,
  student_id          INTEGER REFERENCES users(id) ON DELETE SET NULL,
  student_name        TEXT NOT NULL,
  device_id           TEXT,
  device_lock         TEXT,
  ip_address          TEXT,
  answers             TEXT,
  score               REAL DEFAULT 0,
  possible_duplicate  INTEGER DEFAULT 0,
  diagnostic_feedback TEXT,
  submitted_at        TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX idx_mcq_attempts_test ON mcq_attempts(test_id);
CREATE UNIQUE INDEX uq_mcq_attempts_device ON mcq_attempts(test_id, device_lock) WHERE device_lock IS NOT NULL;

-- ============ Online tests ============

CREATE TABLE online_tests (
  id                 INTEGER PRIMARY KEY AUTOINCREMENT,
  org_id             INTEGER NOT NULL REFERENCES orgs(id),
  teacher_id         INTEGER NOT NULL REFERENCES users(id),
  title              TEXT,
  deadline           TEXT,
  status             TEXT DEFAULT 'draft',
  code               TEXT UNIQUE,
  audio_path         TEXT,
  extra_instructions TEXT,
  created_at         TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX idx_online_tests_org ON online_tests(org_id, teacher_id);

CREATE TABLE online_test_sections (
  id                INTEGER PRIMARY KEY AUTOINCREMENT,
  test_id           INTEGER NOT NULL REFERENCES online_tests(id) ON DELETE CASCADE,
  section_title     TEXT,
  section_type      TEXT,
  part_number       INTEGER DEFAULT 1,
  instructions_text TEXT,
  passage_text      TEXT,
  transcript        TEXT,
  order_index       INTEGER DEFAULT 0
);
CREATE INDEX idx_online_sections_test ON online_test_sections(test_id);

CREATE TABLE online_test_questions (
  id                 INTEGER PRIMARY KEY AUTOINCREMENT,
  section_id         INTEGER NOT NULL REFERENCES online_test_sections(id) ON DELETE CASCADE,
  question_type      TEXT,
  question_text      TEXT,
  options            TEXT,
  correct_answer     TEXT,
  min_words          INTEGER,
  max_words          INTEGER,
  points             REAL DEFAULT 1,
  order_index        INTEGER DEFAULT 0,
  stimulus_image_url TEXT,
  has_visual_options INTEGER DEFAULT 0,
  group_title        TEXT,
  group_instructions TEXT,
  shared_word_bank   TEXT,
  word_bank          TEXT
);
CREATE INDEX idx_online_questions_section ON online_test_questions(section_id);

CREATE TABLE online_test_attempts (
  id                  INTEGER PRIMARY KEY AUTOINCREMENT,
  org_id              INTEGER NOT NULL REFERENCES orgs(id),
  test_id             INTEGER NOT NULL REFERENCES online_tests(id) ON DELETE CASCADE,
  student_id          INTEGER REFERENCES users(id) ON DELETE SET NULL,
  student_name        TEXT,
  device_id           TEXT,
  device_lock         TEXT,
  ip_address          TEXT,
  answers             TEXT,
  score               REAL DEFAULT 0,
  max_score           REAL DEFAULT 0,
  status              TEXT DEFAULT 'pending_review',
  possible_duplicate  INTEGER DEFAULT 0,
  diagnostic_report   TEXT,
  termination_reason  TEXT DEFAULT 'normal',
  security_violations TEXT,
  submitted_at        TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX idx_online_attempts_test ON online_test_attempts(test_id);
CREATE UNIQUE INDEX uq_online_attempts_device ON online_test_attempts(test_id, device_lock) WHERE device_lock IS NOT NULL;
