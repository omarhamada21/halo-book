import { db } from '../db/client.js';
import { deleteAssignmentsCascade } from '../db/cascade.js';

// ----------------- ASSIGNMENT CLEANUP LIFECYCLE -----------------
// 2-day grace period gives teachers time to review scores and handle dispute edge cases before permanent deletion.
async function cleanExpiredAssignments() {
  try {
    const rows = await db.execute('SELECT id, due_at FROM assignments WHERE due_at IS NOT NULL');
    const now = Date.now();
    const TWO_DAYS_MS = 2 * 24 * 60 * 60 * 1000;
    const ids = rows.rows
      .filter((r) => {
        const ddl = new Date(r.due_at).getTime();
        return !isNaN(ddl) && now > ddl + TWO_DAYS_MS;
      })
      .map((r) => Number(r.id));
    if (!ids.length) return;
    await deleteAssignmentsCascade(ids);
    console.log(`[Auto-Cleanup] Purged expired assignment IDs ${ids.join(', ')}`);
  } catch (err) {
    console.error('[Auto-Cleanup Notice]:', err.message);
  }
}

let timer = null;
function startCleanupSchedule() {
  if (timer) return;
  cleanExpiredAssignments();
  timer = setInterval(cleanExpiredAssignments, 60 * 60 * 1000);
}

export { cleanExpiredAssignments, startCleanupSchedule };
