-- Listening (MCQ) tests and online tests can be assigned to a class, like assignments.
-- NULL = share-link only (open to anyone with the link, as before).
ALTER TABLE mcq_tests ADD COLUMN class_id INTEGER REFERENCES classes(id) ON DELETE SET NULL;
ALTER TABLE online_tests ADD COLUMN class_id INTEGER REFERENCES classes(id) ON DELETE SET NULL;
CREATE INDEX idx_mcq_tests_class ON mcq_tests(class_id);
CREATE INDEX idx_online_tests_class ON online_tests(class_id);
