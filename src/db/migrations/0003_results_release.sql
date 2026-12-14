-- Students see a result only after the teacher releases it. NULL = hidden from students.
-- One timestamp per assignment/test (not per review row: every teacher autosave inserts a new review).
ALTER TABLE assignments ADD COLUMN results_released_at TEXT;
ALTER TABLE mcq_tests ADD COLUMN results_released_at TEXT;
ALTER TABLE online_tests ADD COLUMN results_released_at TEXT;

-- Listening scores were always shown to students straight after submitting: keep that for existing tests.
UPDATE mcq_tests SET results_released_at = datetime('now');

-- Who checked an online-test attempt, so teacher-checked work can be told apart from AI-only grading.
ALTER TABLE online_test_attempts ADD COLUMN reviewed_by INTEGER REFERENCES users(id);
ALTER TABLE online_test_attempts ADD COLUMN reviewed_at TEXT;
