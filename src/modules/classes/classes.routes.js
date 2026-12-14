import bcrypt from 'bcryptjs';
import crypto from 'crypto';
import { isStrongPassword } from '../../config/env.js';
import { db } from '../../db/client.js';
import { authenticateToken, requireApprovedUser } from '../../middleware/auth.js';
import { rateLimit } from '../../middleware/rateLimit.js';
import { canManage, ownerScope, staffOnly } from '../../middleware/tenant.js';

const staff = [authenticateToken, requireApprovedUser, ...staffOnly];
const USERNAME_RE = /^[a-z0-9._-]{3,32}$/;
const PASSWORD_RULE = 'Password must be at least 8 characters and include uppercase, lowercase, a number, and a special character.';

function newJoinCode() {
  return crypto.randomBytes(4).toString('hex').slice(0, 6).toUpperCase();
}

async function loadManagedClass(req, classId) {
  const cls = await req.db.getById('classes', classId);
  if (!cls || !canManage(req, cls.teacher_id)) return null;
  return cls;
}

function validateStudentFields({ fullName, username, password }) {
  if (!fullName || !String(fullName).trim()) return 'Full name is required.';
  if (!USERNAME_RE.test(String(username || '').toLowerCase().trim())) {
    return 'Username must be 3-32 characters: letters, numbers, dot, dash or underscore.';
  }
  if (!isStrongPassword(password)) return PASSWORD_RULE;
  return null;
}

// Student account + org membership + class enrollment, written atomically
async function createStudentAccount({ fullName, username, password, orgId, classId, status }) {
  const cleanUsername = String(username).toLowerCase().trim();
  const passwordHash = await bcrypt.hash(password, 10);
  const memberStatus = status === 'active' ? 'active' : 'pending';
  const results = await db.batch([
    {
      sql: "INSERT INTO users (username, password_hash, full_name, role, status) VALUES (?, ?, ?, 'student', 'approved')",
      args: [cleanUsername, passwordHash, String(fullName).trim()]
    },
    {
      sql: "INSERT INTO org_members (org_id, user_id, role, status) VALUES (?, last_insert_rowid(), 'student', ?)",
      args: [orgId, memberStatus]
    },
    {
      sql: 'INSERT INTO enrollments (class_id, student_id, org_id, status) VALUES (?, (SELECT id FROM users WHERE username = ?), ?, ?)',
      args: [classId, cleanUsername, orgId, status]
    }
  ], 'write');
  return Number(results[0].lastInsertRowid);
}

function isUniqueViolation(err) {
  return /UNIQUE constraint failed/i.test(String(err && err.message));
}

export function registerClassRoutes(app) {

// ----------------- CLASSES (teacher side) -----------------
app.get('/api/classes', ...staff, async (req, res) => {
  try {
    const scope = ownerScope(req, 'c.teacher_id');
    const result = await db.execute({
      sql: `SELECT c.id, c.name, c.subject, c.join_code, c.requires_approval, c.created_at, c.teacher_id,
                   (SELECT COUNT(*) FROM enrollments e WHERE e.class_id = c.id AND e.status = 'active') AS active_count,
                   (SELECT COUNT(*) FROM enrollments e WHERE e.class_id = c.id AND e.status = 'pending') AS pending_count
            FROM classes c
            WHERE c.org_id = ? AND c.archived_at IS NULL${scope.sql}
            ORDER BY c.id DESC`,
      args: [req.ctx.orgId, ...scope.args]
    });
    res.json({ success: true, classes: result.rows });
  } catch (err) {
    res.status(500).json({ success: false, error: 'Failed to fetch classes.' });
  }
});

app.post('/api/classes', ...staff, async (req, res) => {
  try {
    const name = String(req.body.name || '').trim();
    if (!name) return res.status(400).json({ success: false, error: 'Class name is required.' });

    const id = await req.db.insert('classes', {
      teacher_id: req.ctx.userId,
      name,
      subject: req.body.subject ? String(req.body.subject).trim() : null,
      join_code: newJoinCode(),
      requires_approval: req.body.requiresApproval === false ? 0 : 1
    });
    res.json({ success: true, class: await req.db.getById('classes', id) });
  } catch (err) {
    res.status(500).json({ success: false, error: 'Failed to create class.' });
  }
});

app.post('/api/classes/:classId/archive', ...staff, async (req, res) => {
  const cls = await loadManagedClass(req, Number(req.params.classId));
  if (!cls) return res.status(404).json({ success: false, error: 'Class not found.' });
  await req.db.update('classes', cls.id, { archived_at: new Date().toISOString() });
  res.json({ success: true });
});

app.get('/api/classes/:classId/enrollments', ...staff, async (req, res) => {
  try {
    const cls = await loadManagedClass(req, Number(req.params.classId));
    if (!cls) return res.status(404).json({ success: false, error: 'Class not found.' });

    const result = await db.execute({
      sql: `SELECT e.student_id, e.status, e.joined_at, u.full_name, u.username
            FROM enrollments e JOIN users u ON u.id = e.student_id
            WHERE e.class_id = ? AND e.org_id = ? AND e.status != 'removed' AND u.deleted_at IS NULL
            ORDER BY e.status DESC, u.full_name`,
      args: [cls.id, req.ctx.orgId]
    });
    res.json({ success: true, class: cls, enrollments: result.rows });
  } catch (err) {
    res.status(500).json({ success: false, error: 'Failed to fetch enrollments.' });
  }
});

// status: 'active' approves (and activates the org membership), 'removed' takes the student out of the class
app.post('/api/classes/:classId/enrollments/:studentId', ...staff, async (req, res) => {
  try {
    const { status } = req.body;
    if (!['active', 'removed'].includes(status)) return res.status(400).json({ success: false, error: 'Invalid status.' });

    const cls = await loadManagedClass(req, Number(req.params.classId));
    if (!cls) return res.status(404).json({ success: false, error: 'Class not found.' });
    const studentId = Number(req.params.studentId);

    const statements = [{
      sql: 'UPDATE enrollments SET status = ? WHERE class_id = ? AND student_id = ? AND org_id = ?',
      args: [status, cls.id, studentId, req.ctx.orgId]
    }];
    if (status === 'active') {
      statements.push({
        sql: "UPDATE org_members SET status = 'active' WHERE org_id = ? AND user_id = ? AND role = 'student'",
        args: [req.ctx.orgId, studentId]
      });
    }
    const [result] = await db.batch(statements, 'write');
    if (!result.rowsAffected) return res.status(404).json({ success: false, error: 'Enrollment not found.' });
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ success: false, error: 'Failed to update enrollment.' });
  }
});

// Teacher-created student account (for students without email), enrolled and active immediately
app.post('/api/classes/:classId/students', ...staff, async (req, res) => {
  try {
    const cls = await loadManagedClass(req, Number(req.params.classId));
    if (!cls) return res.status(404).json({ success: false, error: 'Class not found.' });

    const problem = validateStudentFields(req.body);
    if (problem) return res.status(400).json({ success: false, error: problem });

    const studentId = await createStudentAccount({
      fullName: req.body.fullName,
      username: req.body.username,
      password: req.body.password,
      orgId: req.ctx.orgId,
      classId: cls.id,
      status: 'active'
    });
    res.json({ success: true, studentId });
  } catch (err) {
    if (isUniqueViolation(err)) return res.status(400).json({ success: false, error: 'That username is already taken.' });
    console.error('Create student account error:', err.message, err.cause ? `(${err.cause.code || err.cause.message})` : '');
    res.status(500).json({ success: false, error: 'Failed to create student account.' });
  }
});

// ----------------- STUDENTS -----------------

// Self-registration with a class join code
app.post('/api/public/students/register', rateLimit({ windowMs: 15 * 60 * 1000, max: 10 }), async (req, res) => {
  try {
    const joinCode = String(req.body.joinCode || '').toUpperCase().trim();
    const cls = (await db.execute({
      sql: 'SELECT id, org_id, requires_approval FROM classes WHERE join_code = ? AND archived_at IS NULL',
      args: [joinCode]
    })).rows[0];
    if (!cls) return res.status(404).json({ success: false, error: 'Class code not found.' });

    const problem = validateStudentFields(req.body);
    if (problem) return res.status(400).json({ success: false, error: problem });

    await createStudentAccount({
      fullName: req.body.fullName,
      username: req.body.username,
      password: req.body.password,
      orgId: Number(cls.org_id),
      classId: Number(cls.id),
      status: Number(cls.requires_approval) ? 'pending' : 'active'
    });
    res.json({ success: true, pendingApproval: Number(cls.requires_approval) === 1 });
  } catch (err) {
    if (isUniqueViolation(err)) return res.status(400).json({ success: false, error: 'That username is already taken.' });
    console.error('Student self-registration error:', err.message, err.cause ? `(${err.cause.code || err.cause.message})` : '');
    res.status(500).json({ success: false, error: 'Failed to register.' });
  }
});

// A logged-in student joining another class
app.post('/api/student/classes/join', rateLimit({ windowMs: 15 * 60 * 1000, max: 20 }), authenticateToken, async (req, res) => {
  try {
    if (req.user.role !== 'student') return res.status(403).json({ success: false, error: 'Only student accounts can join classes.' });
    const joinCode = String(req.body.joinCode || '').toUpperCase().trim();
    const cls = (await db.execute({
      sql: 'SELECT id, org_id, requires_approval FROM classes WHERE join_code = ? AND archived_at IS NULL',
      args: [joinCode]
    })).rows[0];
    if (!cls) return res.status(404).json({ success: false, error: 'Class code not found.' });

    const status = Number(cls.requires_approval) ? 'pending' : 'active';
    await db.batch([
      {
        sql: `INSERT INTO org_members (org_id, user_id, role, status) VALUES (?, ?, 'student', ?)
              ON CONFLICT (org_id, user_id) DO UPDATE SET status = CASE WHEN status = 'active' THEN 'active' ELSE excluded.status END`,
        args: [cls.org_id, req.user.id, status]
      },
      {
        sql: `INSERT INTO enrollments (class_id, student_id, org_id, status) VALUES (?, ?, ?, ?)
              ON CONFLICT (class_id, student_id) DO NOTHING`,
        args: [cls.id, req.user.id, cls.org_id, status]
      }
    ], 'write');
    res.json({ success: true, pendingApproval: status === 'pending' });
  } catch (err) {
    res.status(500).json({ success: false, error: 'Failed to join class.' });
  }
});

app.get('/api/student/assignments', authenticateToken, async (req, res) => {
  try {
    if (req.user.role !== 'student') return res.status(403).json({ success: false, error: 'Student accounts only.' });
    const sid = req.user.id;

    const classes = await db.execute({
      sql: `SELECT c.id, c.name, c.subject, e.status, t.full_name AS teacher_name
            FROM enrollments e
            JOIN classes c ON c.id = e.class_id
            LEFT JOIN users t ON t.id = c.teacher_id
            WHERE e.student_id = ? AND e.status != 'removed' AND c.archived_at IS NULL
            ORDER BY c.name`,
      args: [sid]
    });

    // Only work from classes the student is ACTIVE in (pending students see nothing yet)
    const assignments = await db.execute({
      sql: `SELECT a.code, a.bundle_code, a.title, a.group_title, a.due_at, a.class_id, c.name AS class_name,
                   EXISTS (SELECT 1 FROM submissions s WHERE s.assignment_id = a.id AND s.student_id = ?) AS submitted
            FROM assignments a
            JOIN classes c ON c.id = a.class_id AND c.archived_at IS NULL
            JOIN enrollments e ON e.class_id = a.class_id AND e.student_id = ? AND e.status = 'active'
            ORDER BY a.due_at IS NULL, a.due_at, a.id`,
      args: [sid, sid]
    });
    const mcqTests = await db.execute({
      sql: `SELECT t.code, t.title, t.deadline AS due_at, t.class_id, c.name AS class_name,
                   CASE WHEN t.results_released_at IS NOT NULL
                        THEN (SELECT score FROM mcq_attempts m WHERE m.test_id = t.id AND m.student_id = ? ORDER BY m.id DESC LIMIT 1)
                   END AS score,
                   EXISTS (SELECT 1 FROM mcq_attempts m WHERE m.test_id = t.id AND m.student_id = ?) AS submitted
            FROM mcq_tests t
            JOIN classes c ON c.id = t.class_id AND c.archived_at IS NULL
            JOIN enrollments e ON e.class_id = t.class_id AND e.student_id = ? AND e.status = 'active'
            WHERE t.status = 'published'
            ORDER BY t.deadline IS NULL, t.deadline, t.id DESC`,
      args: [sid, sid, sid]
    });
    const onlineTests = await db.execute({
      sql: `SELECT t.code, t.title, t.deadline AS due_at, t.class_id, c.name AS class_name,
                   EXISTS (SELECT 1 FROM online_test_attempts o WHERE o.test_id = t.id AND o.student_id = ?) AS submitted
            FROM online_tests t
            JOIN classes c ON c.id = t.class_id AND c.archived_at IS NULL
            JOIN enrollments e ON e.class_id = t.class_id AND e.student_id = ? AND e.status = 'active'
            WHERE t.status = 'published'
            ORDER BY t.deadline IS NULL, t.deadline, t.id DESC`,
      args: [sid, sid]
    });

    res.json({
      success: true,
      classes: classes.rows,
      assignments: assignments.rows,
      mcqTests: mcqTests.rows,
      onlineTests: onlineTests.rows
    });
  } catch (err) {
    console.error('Student work list error:', err.message, err.cause ? `(${err.cause.code || err.cause.message})` : '');
    res.status(500).json({ success: false, error: 'Failed to load your classes and work.' });
  }
});

// ----------------- STUDENT RESULTS -----------------
// A student sees only their own work, and only once the teacher has released that assignment/test.
// Answer keys, transcripts, integrity scores, IPs and proctoring data never leave the server here.

function parseJson(value, fallback) {
  if (value === null || value === undefined || value === '') return fallback;
  if (typeof value !== 'string') return value;
  try { return JSON.parse(value); } catch (_) { return fallback; }
}

app.get('/api/student/results', authenticateToken, async (req, res) => {
  try {
    if (req.user.role !== 'student') return res.status(403).json({ success: false, error: 'Student accounts only.' });
    const sid = req.user.id;

    const homework = await db.execute({
      sql: `SELECT 'homework' AS kind, sr.id, COALESCE(a.group_title, a.title) AS group_title, a.title, c.name AS class_name,
                   sr.total_score AS score_display, sr.created_at AS submitted_at, a.results_released_at AS released_at, a.due_at
            FROM submission_results sr
            JOIN assignments a ON a.id = sr.assignment_id
            LEFT JOIN classes c ON c.id = a.class_id
            WHERE sr.student_id = ? AND a.results_released_at IS NOT NULL AND sr.status IN ('graded', 'reviewed')`,
      args: [sid]
    });
    const listening = await db.execute({
      sql: `SELECT 'listening' AS kind, m.id, t.title, c.name AS class_name, m.score AS score_display,
                   m.submitted_at, t.results_released_at AS released_at
            FROM mcq_attempts m
            JOIN mcq_tests t ON t.id = m.test_id
            LEFT JOIN classes c ON c.id = t.class_id
            WHERE m.student_id = ? AND t.results_released_at IS NOT NULL`,
      args: [sid]
    });
    const online = await db.execute({
      sql: `SELECT 'online' AS kind, o.id, t.title, c.name AS class_name, o.score, o.max_score, o.status,
                   o.submitted_at, t.results_released_at AS released_at
            FROM online_test_attempts o
            JOIN online_tests t ON t.id = o.test_id
            LEFT JOIN classes c ON c.id = t.class_id
            WHERE o.student_id = ? AND t.results_released_at IS NOT NULL`,
      args: [sid]
    });

    const results = [
      ...homework.rows.map((r) => ({ ...r })),
      ...listening.rows.map((r) => ({ ...r })),
      ...online.rows.map((r) => ({
        kind: r.kind, id: r.id, title: r.title, class_name: r.class_name,
        submitted_at: r.submitted_at, released_at: r.released_at,
        still_marking: r.status !== 'graded',
        score_display: r.status === 'graded' ? `${Number(r.score) || 0}/${Number(r.max_score) || 0}` : null
      }))
    ].sort((a, b) => String(b.submitted_at).localeCompare(String(a.submitted_at)));

    res.json({ success: true, results });
  } catch (err) {
    console.error('Student results list error:', err.message);
    res.status(500).json({ success: false, error: 'Failed to load your results.' });
  }
});

app.get('/api/student/results/:kind/:id', authenticateToken, async (req, res) => {
  try {
    if (req.user.role !== 'student') return res.status(403).json({ success: false, error: 'Student accounts only.' });
    const sid = req.user.id;
    const id = Number(req.params.id);
    const notFound = () => res.status(404).json({ success: false, error: 'Result not found or not released yet.' });
    if (!Number.isInteger(id) || id <= 0) return notFound();

    if (req.params.kind === 'homework') {
      const r = (await db.execute({
        sql: `SELECT sr.total_score, sr.category_breakdown, sr.mistakes, sr.weaknesses, sr.created_at,
                     a.title, a.group_title, c.name AS class_name, a.due_at
              FROM submission_results sr
              JOIN assignments a ON a.id = sr.assignment_id
              LEFT JOIN classes c ON c.id = a.class_id
              WHERE sr.id = ? AND sr.student_id = ? AND a.results_released_at IS NOT NULL
                AND sr.status IN ('graded', 'reviewed')`,
        args: [id, sid]
      })).rows[0];
      if (!r) return notFound();
      return res.json({
        success: true,
        result: {
          kind: 'homework',
          title: r.group_title && r.group_title !== r.title ? `${r.group_title} · ${r.title}` : r.title,
          class_name: r.class_name,
          submitted_at: r.created_at,
          due_at: r.due_at,
          score_display: r.total_score,
          breakdown: r.category_breakdown || '',
          mistakes: r.mistakes || '',
          weaknesses: r.weaknesses || ''
        }
      });
    }

    if (req.params.kind === 'listening') {
      const r = (await db.execute({
        sql: `SELECT m.score, m.diagnostic_feedback, m.submitted_at, t.title, c.name AS class_name
              FROM mcq_attempts m
              JOIN mcq_tests t ON t.id = m.test_id
              LEFT JOIN classes c ON c.id = t.class_id
              WHERE m.id = ? AND m.student_id = ? AND t.results_released_at IS NOT NULL`,
        args: [id, sid]
      })).rows[0];
      if (!r) return notFound();
      const diags = parseJson(r.diagnostic_feedback, []);
      return res.json({
        success: true,
        result: {
          kind: 'listening',
          title: r.title,
          class_name: r.class_name,
          submitted_at: r.submitted_at,
          score_display: r.score,
          skills: (Array.isArray(diags) ? diags : []).map((d) => ({
            skill: d.main_skill || '',
            sub_skill: d.sub_skill || '',
            issue: d.observable_error || '',
            advice: d.diagnosis_and_strategy || '',
            practice: d.intervention || ''
          }))
        }
      });
    }

    if (req.params.kind === 'online') {
      const r = (await db.execute({
        sql: `SELECT o.answers, o.score, o.max_score, o.status, o.diagnostic_report, o.submitted_at, t.title, c.name AS class_name
              FROM online_test_attempts o
              JOIN online_tests t ON t.id = o.test_id
              LEFT JOIN classes c ON c.id = t.class_id
              WHERE o.id = ? AND o.student_id = ? AND t.results_released_at IS NOT NULL`,
        args: [id, sid]
      })).rows[0];
      if (!r) return notFound();
      const base = { kind: 'online', title: r.title, class_name: r.class_name, submitted_at: r.submitted_at };
      if (r.status !== 'graded') return res.json({ success: true, result: { ...base, still_marking: true } });

      const answers = parseJson(r.answers, []);
      const report = parseJson(r.diagnostic_report, null);
      return res.json({
        success: true,
        result: {
          ...base,
          score_display: `${Number(r.score) || 0}/${Number(r.max_score) || 0}`,
          summary: report && report.summary ? report.summary.overall_performance || '' : '',
          questions: (Array.isArray(answers) ? answers : []).map((a, i) => {
            const ev = a.writing_evaluation && typeof a.writing_evaluation === 'object' ? a.writing_evaluation : null;
            return {
              number: i + 1,
              section_type: a.section_type || '',
              question_type: a.question_type || '',
              question_text: a.question_text || '',
              your_answer: a.question_type === 'writing' ? (a.transcribed_text || a.student_answer || '') : (a.student_answer ?? ''),
              points_awarded: Number(a.points_awarded) || 0,
              max_points: Number(a.max_points) || 0,
              teacher_feedback: a.teacher_feedback || '',
              commentary: ev ? ev.commentary || '' : '',
              achieved: ev && Array.isArray(ev.achieved_criteria) ? ev.achieved_criteria : [],
              missed: ev && Array.isArray(ev.missed_criteria) ? ev.missed_criteria : []
            };
          }),
          skills: (report && Array.isArray(report.diagnostics) ? report.diagnostics : []).map((d) => ({
            question_number: d.question_number || null,
            skill: d.framework_skill || '',
            sub_skill: d.sub_skill || '',
            issue: d.misconception || '',
            practice: d.intervention_strategy || ''
          }))
        }
      });
    }

    return notFound();
  } catch (err) {
    console.error('Student result detail error:', err.message);
    res.status(500).json({ success: false, error: 'Failed to load this result.' });
  }
});
}
