import { db, tursoUrl } from './client.js';
import { currentVersion, latestVersion } from './migrate.js';
import { startCleanupSchedule } from '../jobs/cleanExpiredAssignments.js';

// Verifies the database is on the expected schema; never creates or alters tables (that is `npm run db:migrate`).
async function initDatabase() {
  const legacy = await db.execute("SELECT 1 FROM pragma_table_info('users') WHERE name = 'password'");
  if (legacy.rows.length) {
    throw new Error(`Database at ${tursoUrl} uses the legacy schema. Point TURSO_DATABASE_URL at the new database.`);
  }

  const have = await currentVersion(db);
  const want = latestVersion();
  if (have !== want) {
    throw new Error(`Database schema is at version ${have}, code expects ${want}. Run: npm run db:migrate`);
  }

  console.log('Connected to Database successfully.');
  startCleanupSchedule();
}

export { initDatabase };
