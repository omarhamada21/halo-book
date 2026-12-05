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
app.post('/api/student/classes/join', authenticateToken, async (req, res) => {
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
                   (SELECT score FROM mcq_attempts m WHERE m.test_id = t.id AND m.student_id = ? ORDER BY m.id DESC LIMIT 1) AS score,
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
}
