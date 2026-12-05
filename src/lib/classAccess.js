import { db } from '../db/client.js';
import { resolveOptionalUser } from '../middleware/auth.js';
import { canManage } from '../middleware/tenant.js';

// Who is opening/submitting a piece of student work (assignment, MCQ test, online test).
//
// - Work linked to a class (classId set) is only open to signed-in students with an ACTIVE
//   enrollment in that class. Staff of the same org may open it too (to preview).
// - Work with no class keeps the public share-link behaviour; a signed-in student who is an
//   active member of the org is still linked to their account.
//
// Returns { ok: true, student, className } where `student` is the signed-in student account
// (or null for guests/staff), or { ok: false, status, body } ready to send.
async function checkClassAccess(req, { orgId, classId }) {
  const user = await resolveOptionalUser(req);
  const student = user && user.role === 'student' ? user : null;

  if (classId === null || classId === undefined) {
    if (!student) return { ok: true, student: null, className: null };
    const member = await db.execute({
      sql: "SELECT 1 FROM org_members WHERE org_id = ? AND user_id = ? AND role = 'student' AND status = 'active'",
      args: [orgId, student.id]
    });
    return { ok: true, student: member.rows.length ? student : null, className: null };
  }

  if (!user) {
    return deny(401, 'CLASS_LOGIN_REQUIRED',
      'This work is for a class. Please sign in with your student account to open it.');
  }

  if (!student) {
    const staff = await db.execute({
      sql: "SELECT 1 FROM org_members WHERE org_id = ? AND user_id = ? AND role IN ('admin','teacher') AND status = 'active'",
      args: [orgId, user.id]
    });
    if (staff.rows.length || user.role === 'root') return { ok: true, student: null, className: null };
    return deny(403, 'CLASS_NOT_ENROLLED', 'This work is only for students in its class.');
  }

  const enrollment = await db.execute({
    sql: `SELECT e.status, c.name AS class_name
          FROM enrollments e JOIN classes c ON c.id = e.class_id
          WHERE e.class_id = ? AND e.student_id = ? AND c.archived_at IS NULL`,
    args: [classId, student.id]
  });
  const row = enrollment.rows[0];
  if (!row || row.status === 'removed') {
    return deny(403, 'CLASS_NOT_ENROLLED',
      'You are not in the class for this work. Ask your teacher for the class code and join from your student page.');
  }
  if (row.status !== 'active') {
    return deny(403, 'CLASS_PENDING', 'Your teacher has not approved you for this class yet.');
  }
  return { ok: true, student, className: row.class_name };
}

function deny(status, code, message) {
  // `error` is the human message for the assignment/MCQ pages; `code` lets every page detect the case
  return { ok: false, status, body: { success: false, code, error: message, message, loginUrl: '/login.html' } };
}

// Shape sent to the student pages so they can show (and lock) the student's own name
function viewerInfo(access) {
  if (!access || !access.student) return null;
  return { name: access.student.name, username: access.student.username, className: access.className };
}

// Teacher side: validates an optional `classId` from a request body (staff routes only, needs req.db/req.ctx).
// Missing key -> { ok, unchanged } so older clients keep the current class; '' or null -> no class.
async function resolveClassForTeacher(req, rawClassId) {
  if (rawClassId === undefined) return { ok: true, unchanged: true, classId: null };
  if (rawClassId === null || rawClassId === '') return { ok: true, unchanged: false, classId: null };
  const cls = await req.db.getById('classes', Number(rawClassId));
  if (!cls || cls.archived_at || !canManage(req, cls.teacher_id)) return { ok: false };
  return { ok: true, unchanged: false, classId: Number(cls.id) };
}

// SELECT columns telling the teacher who a submission belongs to: the student's username and class.
// Class = the work's own class when it has one, otherwise the student's active classes in that org.
// Arguments are column expressions written in code (never user input).
function studentIdentityColumns(studentCol, orgCol, itemClassCol) {
  return `(SELECT username FROM users WHERE id = ${studentCol}) AS student_username,
    CASE WHEN ${studentCol} IS NULL THEN NULL ELSE COALESCE(
      (SELECT name FROM classes WHERE id = ${itemClassCol}),
      (SELECT GROUP_CONCAT(c.name, ', ') FROM enrollments e JOIN classes c ON c.id = e.class_id
        WHERE e.student_id = ${studentCol} AND e.org_id = ${orgCol} AND e.status = 'active' AND c.archived_at IS NULL)
    ) END AS student_class`;
}

export { checkClassAccess, viewerInfo, resolveClassForTeacher, studentIdentityColumns };
