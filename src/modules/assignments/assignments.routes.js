import crypto from 'crypto';
import { db } from '../../db/client.js';
import { deleteAssignmentsCascade, deleteSubmissionsCascade } from '../../db/cascade.js';
import { checkClassAccess, studentIdentityColumns, viewerInfo } from '../../lib/classAccess.js';
import { isInvalidOrCollidedDeviceId } from '../../lib/deviceId.js';
import { isImage, isPdf } from '../../lib/fileTypes.js';
import { parseAwardedScore } from '../../lib/score.js';
import { extractText } from '../../lib/text.js';
import { authenticateToken, requireApprovedUser } from '../../middleware/auth.js';
import { canManage, ownerScope, staffOnly } from '../../middleware/tenant.js';
import { upload } from '../../middleware/uploads.js';

const staff = [authenticateToken, requireApprovedUser, ...staffOnly];

// Splits uploaded rubric files into extractable text and inline parts Gemini reads directly
async function buildSchemeFromFiles(schemeFiles, initialText) {
  let schemeText = initialText || '';
  const inlineParts = [];

  for (const sFile of schemeFiles) {
    if (isPdf(sFile)) {
      const pdfTxt = await extractText(sFile);
      if (pdfTxt && pdfTxt.trim()) {
        schemeText += `\n[Rubric Content]:\n${pdfTxt}\n`;
      } else {
        inlineParts.push({ inlineData: { mimeType: 'application/pdf', data: sFile.buffer.toString('base64') } });
      }
    } else if (isImage(sFile)) {
      let mimeType = sFile.mimetype || 'image/png';
      if (!mimeType.startsWith('image/')) mimeType = 'image/png';
      inlineParts.push({ inlineData: { mimeType, data: sFile.buffer.toString('base64') } });
    } else {
      const txt = await extractText(sFile);
      if (txt.trim()) schemeText += `\n[Rubric File: ${sFile.originalname}]\n${txt}\n`;
    }
  }
  return { schemeText, inlineParts };
}

async function createTask(req, { title, bundleCode, groupTitle, dueAt, createdBy, classId = null, schemeFiles, schemeText }) {
  const scheme = await buildSchemeFromFiles(schemeFiles, schemeText);
  const markSchemeId = await req.db.insert('mark_schemes', {
    created_by: createdBy,
    title,
    scheme_text: scheme.schemeText,
    scheme_files_json: JSON.stringify(scheme.inlineParts)
  });
  const code = crypto.randomBytes(4).toString('hex');
  await req.db.insert('assignments', {
    class_id: classId,
    mark_scheme_id: markSchemeId,
    created_by: createdBy,
    code,
    bundle_code: bundleCode,
    group_title: groupTitle,
    title,
    due_at: dueAt
  });
  return code;
}

async function findAssignmentByCode(req, code, columns = 'id, created_by') {
  const scope = ownerScope(req, 'created_by');
  const res = await db.execute({
    sql: `SELECT ${columns} FROM assignments WHERE code = ? AND org_id = ?${scope.sql}`,
    args: [code, req.ctx.orgId, ...scope.args]
  });
  return res.rows[0] || null;
}

function parseSubmissionId(raw) {
  const numId = parseInt(raw, 10);
  return isNaN(numId) || numId <= 0 ? null : numId;
}

export function registerAssignmentRoutes(app) {

// ----------------- ASSIGNMENTS & EVALUATIONS -----------------
app.post('/api/assignments/create-bundle', ...staff, upload.any(), async (req, res) => {
  try {
    const { deadline, groupTitle } = req.body;
    let tasks = [];
    try {
      tasks = JSON.parse(req.body.tasks || '[]');
    } catch (e) {
      return res.status(400).json({ error: 'Invalid tasks configuration.' });
    }

    if (!tasks.length) {
      return res.status(400).json({ error: 'Please configure at least one assignment task.' });
    }

    // Optional: link the bundle to a class so enrolled students see it on their page
    let classId = null;
    if (req.body.classId) {
      const cls = await req.db.getById('classes', Number(req.body.classId));
      if (!cls || !canManage(req, cls.teacher_id)) {
        return res.status(404).json({ error: 'Class not found.' });
      }
      classId = Number(cls.id);
    }

    const bundleCode = crypto.randomBytes(4).toString('hex');
    const dueAt = deadline && deadline.trim() ? deadline.trim() : null;
    const finalGroupTitle = (groupTitle && groupTitle.trim()) ? groupTitle.trim() : (tasks[0].title + ' Bundle');
    const createdTasks = [];

    for (let i = 0; i < tasks.length; i++) {
      const task = tasks[i];
      const title = (task.title && task.title.trim()) ? task.title.trim() : `Task ${i + 1}`;
      const code = await createTask(req, {
        title,
        bundleCode,
        groupTitle: finalGroupTitle,
        dueAt,
        createdBy: req.ctx.userId,
        classId,
        schemeFiles: (req.files || []).filter(f => f.fieldname === `scheme_${i}`),
        schemeText: task.schemeText
      });
      createdTasks.push({ code, title });
    }

    return res.json({
      success: true,
      bundleCode,
      groupTitle: finalGroupTitle,
      tasks: createdTasks,
      link: `${req.protocol}://${req.get('host')}/submit.html?bundle=${bundleCode}`
    });
  } catch (err) {
    console.error('Bundle creation error:', err);
    return res.status(500).json({ error: err.message || 'Failed to create assignment bundle.' });
  }
});

app.post('/api/assignments/bundle/:bundleCode/tasks', ...staff, upload.any(), async (req, res) => {
  try {
    const { bundleCode } = req.params;
    const { title, schemeText } = req.body;

    if (!title || !title.trim()) {
      return res.status(400).json({ success: false, error: 'Task title is required.' });
    }

    const check = await db.execute({
      sql: 'SELECT created_by, group_title, due_at, class_id FROM assignments WHERE bundle_code = ? AND org_id = ? LIMIT 1',
      args: [bundleCode, req.ctx.orgId]
    });
    const parent = check.rows[0];
    if (!parent) {
      return res.status(404).json({ success: false, error: 'Bundle package not found.' });
    }
    if (!canManage(req, parent.created_by)) {
      return res.status(403).json({ success: false, error: 'Unauthorized.' });
    }

    const code = await createTask(req, {
      title: title.trim(),
      bundleCode,
      groupTitle: parent.group_title,
      dueAt: parent.due_at,
      createdBy: Number(parent.created_by),
      classId: parent.class_id === null ? null : Number(parent.class_id),
      schemeFiles: (req.files || []).filter(f => f.fieldname === 'scheme'),
      schemeText
    });

    res.json({ success: true, message: 'Task added successfully with rubric criteria.', code });
  } catch (err) {
    console.error('Add Task Error:', err);
    res.status(500).json({ success: false, error: 'Failed to add task.' });
  }
});

app.patch('/api/assignments/tasks/:code/rename', ...staff, async (req, res) => {
  try {
    const { title } = req.body;
    if (!title || !title.trim()) {
      return res.status(400).json({ success: false, error: 'Task title cannot be empty.' });
    }

    const task = await findAssignmentByCode(req, req.params.code);
    if (!task) {
      return res.status(404).json({ success: false, error: 'Task not found or unauthorized.' });
    }

    await req.db.update('assignments', task.id, { title: title.trim() });
    res.json({ success: true, message: 'Task renamed successfully.', title: title.trim() });
  } catch (err) {
    res.status(500).json({ success: false, error: 'Failed to rename task.' });
  }
});

app.delete('/api/assignments/tasks/:code', ...staff, async (req, res) => {
  try {
    const task = await findAssignmentByCode(req, req.params.code, 'id, bundle_code');
    if (!task) return res.status(404).json({ success: false, error: 'Task not found or unauthorized.' });

    if (task.bundle_code) {
      const countCheck = await db.execute({
        sql: 'SELECT COUNT(*) as cnt FROM assignments WHERE bundle_code = ? AND org_id = ?',
        args: [task.bundle_code, req.ctx.orgId]
      });
      if (countCheck.rows[0].cnt <= 1) {
        return res.status(400).json({ success: false, error: 'Cannot delete the only remaining task in a package. Delete the entire form instead.' });
      }
    }

    await deleteAssignmentsCascade([Number(task.id)]);
    res.json({ success: true, message: 'Task removed successfully.' });
  } catch (err) {
    res.status(500).json({ success: false, error: 'Failed to delete task.' });
  }
});

app.get('/api/public/bundle/:bundleCode', async (req, res) => {
  try {
    const { bundleCode } = req.params;
    const result = await db.execute({
      sql: `SELECT a.id, a.org_id, a.class_id, a.code, a.bundle_code, a.group_title, a.title, a.due_at, u.full_name as teacher_name
            FROM assignments a
            JOIN users u ON a.created_by = u.id
            WHERE a.bundle_code = ? OR a.code = ?
            ORDER BY a.id ASC`,
      args: [bundleCode, bundleCode]
    });

    if (!result.rows || result.rows.length === 0) {
      return res.status(404).json({ error: 'Assignment bundle not found or expired.' });
    }

    const first = result.rows[0];
    const access = await checkClassAccess(req, { orgId: Number(first.org_id), classId: first.class_id });
    if (!access.ok) return res.status(access.status).json(access.body);
    let isPastDeadline = false;
    if (first.due_at) {
      const ddl = new Date(first.due_at).getTime();
      isPastDeadline = !isNaN(ddl) && Date.now() > ddl;
    }

    res.json({
      success: true,
      teacherName: first.teacher_name,
      groupTitle: first.group_title || first.title,
      deadline: first.due_at,
      isPastDeadline,
      viewer: viewerInfo(access),
      tasks: result.rows.map(r => ({ code: r.code, title: r.title }))
    });
  } catch (err) {
    res.status(500).json({ error: 'Failed to retrieve assignment bundle.' });
  }
});

app.get('/api/assignments', ...staff, async (req, res) => {
  try {
    const scope = ownerScope(req, 'created_by');
    const result = await db.execute({
      sql: `SELECT id, code, bundle_code, group_title, title, due_at AS deadline, created_at,
            (SELECT COUNT(*) FROM submissions WHERE assignment_id = assignments.id) as submission_count
            FROM assignments WHERE org_id = ?${scope.sql} ORDER BY id DESC`,
      args: [req.ctx.orgId, ...scope.args]
    });
    res.json({ success: true, assignments: result.rows });
  } catch (err) {
    res.status(500).json({ error: 'Failed to fetch assignments.' });
  }
});

app.get('/api/assignments/:code/submissions', ...staff, async (req, res) => {
  try {
    const assignment = await findAssignmentByCode(req, req.params.code, 'id, title, due_at AS deadline, bundle_code, results_released_at');
    if (!assignment) return res.status(404).json({ error: 'Assignment not found.' });

    const subsResult = await db.execute({
      sql: `SELECT id, student_id, student_name as name, student_name, teacher_name, device_id, page_count as pageCount, total_score,
            category_breakdown, mistakes, weaknesses, similarity_score, similarity_details, ai_score, ai_details, web_score,
            possible_duplicate, ip_address, created_at, status,
            ${studentIdentityColumns('submission_results.student_id', 'submission_results.org_id', '(SELECT class_id FROM assignments WHERE id = submission_results.assignment_id)')}
            FROM submission_results WHERE assignment_id = ? AND org_id = ? ORDER BY id ASC`,
      args: [assignment.id, req.ctx.orgId]
    });

    const submissions = subsResult.rows || [];

    // If this assignment is part of a multi-task bundle, compute advisory completeness per submission
    if (assignment.bundle_code) {
      const bundleTasksResult = await db.execute({
        sql: 'SELECT id, code, title FROM assignments WHERE bundle_code = ? AND org_id = ? ORDER BY id ASC',
        args: [assignment.bundle_code, req.ctx.orgId]
      });
      const bundleTasks = bundleTasksResult.rows || [];

      if (bundleTasks.length > 1) {
        const bundleSubsResult = await db.execute({
          sql: `SELECT s.id, s.assignment_id, s.student_id, s.student_name, s.device_id
                FROM submission_results s
                JOIN assignments a ON s.assignment_id = a.id
                WHERE a.bundle_code = ? AND a.org_id = ?`,
          args: [assignment.bundle_code, req.ctx.orgId]
        });
        const allBundleSubs = bundleSubsResult.rows || [];

        for (const sub of submissions) {
          const devId = (sub.device_id || '').trim();
          const studentNameClean = (sub.student_name || '').trim().toLowerCase();

          let submittedTaskIds = new Set();
          if (sub.student_id) {
            // Signed-in student: their account is the identity
            allBundleSubs
              .filter(s => Number(s.student_id) === Number(sub.student_id))
              .forEach(s => submittedTaskIds.add(s.assignment_id));
          } else if (devId && !isInvalidOrCollidedDeviceId(devId)) {
            // Match on device_id first (handles typos, device-based tracking)
            allBundleSubs
              .filter(s => s.device_id && s.device_id.trim() === devId)
              .forEach(s => submittedTaskIds.add(s.assignment_id));
          } else if (studentNameClean) {
            // Fallback to normalized student name
            allBundleSubs
              .filter(s => (s.student_name || '').trim().toLowerCase() === studentNameClean)
              .forEach(s => submittedTaskIds.add(s.assignment_id));
          }

          // Always ensure the current task is marked submitted for this record
          submittedTaskIds.add(assignment.id);

          const missingTasks = bundleTasks.filter(t => !submittedTaskIds.has(t.id));
          if (missingTasks.length > 0) {
            sub.missing_tasks = missingTasks.map(t => t.title);
            sub.bundle_missing_label = `Incomplete: missing ${missingTasks.map(t => t.title).join(', ')}`;
            sub.is_incomplete_bundle = true;
          } else {
            sub.missing_tasks = [];
            sub.bundle_missing_label = null;
            sub.is_incomplete_bundle = false;
          }
        }
      }
    }

    res.json({
      success: true,
      assignment,
      submissions
    });
  } catch (err) {
    res.status(500).json({ error: 'Failed to fetch submissions.' });
  }
});

app.post('/api/assignments/:code/update-deadline', ...staff, async (req, res) => {
  try {
    const assignment = await findAssignmentByCode(req, req.params.code);
    if (!assignment) return res.status(404).json({ error: 'Assignment not found or unauthorized.' });

    const { deadline } = req.body;
    const deadlineVal = deadline && deadline.trim() ? deadline.trim() : null;
    await req.db.update('assignments', assignment.id, { due_at: deadlineVal });

    res.json({
      success: true,
      message: 'Deadline updated successfully.',
      deadline: deadlineVal
    });
  } catch (err) {
    res.status(500).json({ error: 'Failed to update deadline.' });
  }
});

// DELETE a single student submission strictly by numeric ID
app.delete('/api/assignments/:code/submissions/:submissionId', ...staff, async (req, res) => {
  const numId = parseSubmissionId(req.params.submissionId);
  if (!numId) {
    return res.status(400).json({ success: false, error: 'Invalid submission ID format. Numeric ID is required.' });
  }

  try {
    const assignment = await findAssignmentByCode(req, req.params.code);
    if (!assignment) {
      return res.status(404).json({ success: false, error: 'Assignment not found or unauthorized.' });
    }

    const subResult = await db.execute({
      sql: 'SELECT id, student_name FROM submission_results WHERE assignment_id = ? AND id = ?',
      args: [assignment.id, numId]
    });
    if (!subResult.rows.length) {
      return res.status(404).json({ success: false, error: 'Submission record not found for this assignment.' });
    }

    const studentName = subResult.rows[0].student_name;
    await deleteSubmissionsCascade([numId]);

    return res.json({
      success: true,
      message: `Submission for "${studentName}" (ID: ${numId}) permanently deleted. Student can now resubmit.`
    });
  } catch (err) {
    console.error('Error deleting submission by ID:', err);
    return res.status(500).json({ success: false, error: 'Failed to remove submission.' });
  }
});

// Show or hide this task's marked results to its students. Body: { released: true|false }
app.post('/api/assignments/:code/release', ...staff, async (req, res) => {
  try {
    const assignment = await findAssignmentByCode(req, req.params.code);
    if (!assignment) return res.status(404).json({ success: false, error: 'Assignment not found or unauthorized.' });

    const released = req.body && req.body.released !== false;
    await db.execute({
      sql: `UPDATE assignments SET results_released_at = ${released ? "datetime('now')" : 'NULL'} WHERE id = ?`,
      args: [assignment.id]
    });
    return res.json({ success: true, released });
  } catch (err) {
    console.error('Error changing assignment result release:', err);
    return res.status(500).json({ success: false, error: 'Failed to update result visibility.' });
  }
});

// Teacher corrections: the AI grading row is kept; changes are stored as a review layered on top.
app.patch('/api/assignments/:code/submissions/:submissionId', ...staff, async (req, res) => {
  const numId = parseSubmissionId(req.params.submissionId);
  if (!numId) {
    return res.status(400).json({ success: false, error: 'Invalid submission ID format. Numeric ID is required.' });
  }

  try {
    const assignment = await findAssignmentByCode(req, req.params.code);
    if (!assignment) {
      return res.status(404).json({ success: false, error: 'Assignment not found or unauthorized.' });
    }

    const current = (await db.execute({
      sql: `SELECT id, grading_id, total_score, category_breakdown, mistakes, weaknesses
            FROM submission_results WHERE assignment_id = ? AND id = ?`,
      args: [assignment.id, numId]
    })).rows[0];
    if (!current) {
      return res.status(404).json({ success: false, error: 'Submission record not found for this assignment.' });
    }

    const statements = [];
    const nameVal = req.body.student_name !== undefined ? req.body.student_name : req.body.name;
    if (nameVal !== undefined) {
      statements.push({ sql: 'UPDATE submissions SET guest_name = ? WHERE id = ?', args: [String(nameVal).trim(), numId] });
    }

    const changed = {};
    for (const field of ['total_score', 'category_breakdown', 'mistakes', 'weaknesses']) {
      if (req.body[field] !== undefined) changed[field] = String(req.body[field]).trim();
    }

    if (!statements.length && !Object.keys(changed).length) {
      return res.status(400).json({ success: false, error: 'No valid update fields provided.' });
    }

    if (Object.keys(changed).length) {
      const merged = { ...current, ...changed };
      let gradingId = current.grading_id;
      if (!gradingId) {
        const created = await db.execute({
          sql: 'INSERT INTO gradings (org_id, submission_id) VALUES (?, ?)',
          args: [req.ctx.orgId, numId]
        });
        gradingId = Number(created.lastInsertRowid);
      }
      statements.push({
        sql: `INSERT INTO reviews (org_id, grading_id, teacher_id, final_score, score_display, breakdown_text, mistakes, weaknesses)
              VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        args: [req.ctx.orgId, gradingId, req.ctx.userId, parseAwardedScore(merged.total_score), merged.total_score,
          merged.category_breakdown, merged.mistakes, merged.weaknesses]
      });
      statements.push({ sql: "UPDATE submissions SET status = 'reviewed' WHERE id = ?", args: [numId] });
    }

    await db.batch(statements, 'write');
    return res.json({ success: true, message: 'Submission updated successfully.' });
  } catch (err) {
    console.error('Error updating submission by ID:', err);
    return res.status(500).json({ success: false, error: 'Failed to update submission.' });
  }
});

app.get('/api/assignments/:code/logs', ...staff, async (req, res) => {
  try {
    const assignment = await findAssignmentByCode(req, req.params.code);
    if (!assignment) return res.status(404).json({ success: false, error: 'Assignment not found or unauthorized.' });

    const result = await db.execute({
      sql: `SELECT student_name, assignment_title, teacher_name, submitted_at
            FROM submission_logs
            WHERE assignment_code = ? AND org_id = ?
            ORDER BY submitted_at DESC`,
      args: [req.params.code, req.ctx.orgId]
    });

    res.json({ success: true, logs: result.rows || [] });
  } catch (err) {
    res.status(500).json({ success: false, error: 'Failed to fetch submission logs.' });
  }
});

app.delete('/api/assignments/:code', ...staff, async (req, res) => {
  try {
    const assignment = await findAssignmentByCode(req, req.params.code, 'id, bundle_code');
    if (!assignment) {
      return res.status(404).json({ success: false, error: 'Assignment not found or unauthorized.' });
    }

    let ids = [Number(assignment.id)];
    if (assignment.bundle_code) {
      const bundleMembers = await db.execute({
        sql: 'SELECT id FROM assignments WHERE bundle_code = ? AND org_id = ?',
        args: [assignment.bundle_code, req.ctx.orgId]
      });
      ids = bundleMembers.rows.map(r => Number(r.id));
    }

    await deleteAssignmentsCascade(ids);
    return res.json({ success: true, message: `Assignment successfully deleted from the database.` });
  } catch (err) {
    return res.status(500).json({ success: false, error: 'Failed to delete assignment.' });
  }
});

app.get('/api/public/assignment/:code/status', async (req, res) => {
  try {
    const { code } = req.params;
    const deviceId = (req.query.deviceId || '').toString().trim();

    if (!code) {
      return res.status(400).json({ error: 'Assignment code is required.' });
    }

    const assignResult = await db.execute({ sql: 'SELECT id, org_id, class_id FROM assignments WHERE code = ?', args: [code] });
    if (!assignResult.rows.length) {
      return res.status(404).json({ error: 'Assignment not found.' });
    }

    // A signed-in student is checked by account, not by device
    const access = await checkClassAccess(req, { orgId: Number(assignResult.rows[0].org_id), classId: assignResult.rows[0].class_id });
    if (access.ok && access.student) {
      const mine = await db.execute({
        sql: 'SELECT id FROM submissions WHERE assignment_id = ? AND student_id = ? LIMIT 1',
        args: [assignResult.rows[0].id, access.student.id]
      });
      return res.json({ success: true, hasSubmitted: mine.rows.length > 0 });
    }

    // A blank, missing, short (< 35 chars), un-hyphenated, or legacy-collided deviceId must never match a lock
    if (isInvalidOrCollidedDeviceId(deviceId)) {
      return res.json({ success: true, hasSubmitted: false });
    }

    const subCheck = await db.execute({
      sql: 'SELECT id FROM submissions WHERE assignment_id = ? AND device_lock = ?',
      args: [assignResult.rows[0].id, deviceId]
    });

    return res.json({ success: true, hasSubmitted: subCheck.rows.length > 0 });
  } catch (err) {
    return res.status(500).json({ error: 'Status check failed.' });
  }
});
}
