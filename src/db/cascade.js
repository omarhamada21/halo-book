import { db } from './client.js';

// Explicit child deletes: FK enforcement is not guaranteed on remote Turso connections.
// ai_runs are kept (submission_id nulled) because they are the cost/audit trail.
function submissionChildStatements(subWhere, args) {
  return [
    {
      sql: `DELETE FROM reviews WHERE grading_id IN (SELECT id FROM gradings WHERE submission_id IN (SELECT id FROM submissions WHERE ${subWhere}))`,
      args
    },
    { sql: `DELETE FROM gradings WHERE submission_id IN (SELECT id FROM submissions WHERE ${subWhere})`, args },
    { sql: `UPDATE ai_runs SET submission_id = NULL WHERE submission_id IN (SELECT id FROM submissions WHERE ${subWhere})`, args }
  ];
}

async function deleteSubmissionsCascade(submissionIds) {
  if (!submissionIds.length) return;
  const marks = submissionIds.map(() => '?').join(',');
  await db.batch([
    ...submissionChildStatements(`id IN (${marks})`, submissionIds),
    { sql: `DELETE FROM submissions WHERE id IN (${marks})`, args: submissionIds }
  ], 'write');
}

async function deleteAssignmentsCascade(assignmentIds) {
  if (!assignmentIds.length) return;
  const marks = assignmentIds.map(() => '?').join(',');
  const schemes = await db.execute({
    sql: `SELECT DISTINCT mark_scheme_id AS id FROM assignments WHERE id IN (${marks})`,
    args: assignmentIds
  });
  const schemeIds = schemes.rows.map((r) => Number(r.id));
  const statements = [
    ...submissionChildStatements(`assignment_id IN (${marks})`, assignmentIds),
    { sql: `DELETE FROM submissions WHERE assignment_id IN (${marks})`, args: assignmentIds },
    { sql: `DELETE FROM assignments WHERE id IN (${marks})`, args: assignmentIds }
  ];
  if (schemeIds.length) {
    statements.push({
      sql: `DELETE FROM mark_schemes WHERE id IN (${schemeIds.map(() => '?').join(',')})
            AND id NOT IN (SELECT mark_scheme_id FROM assignments)`,
      args: schemeIds
    });
  }
  await db.batch(statements, 'write');
}

export { deleteSubmissionsCascade, deleteAssignmentsCascade };
