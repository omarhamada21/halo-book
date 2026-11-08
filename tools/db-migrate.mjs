// Usage: TURSO_DATABASE_URL=<url> [TURSO_AUTH_TOKEN=<token>] node tools/db-migrate.mjs
import { db, tursoUrl } from '../src/db/client.js';
import { runMigrations } from '../src/db/migrate.js';

try {
  console.log(`Migrating ${tursoUrl}`);
  const result = await runMigrations(db);
  console.log(result.applied.length
    ? `Schema version ${result.from} -> ${result.to}`
    : `Already up to date (version ${result.to}).`);
  process.exit(0);
} catch (err) {
  console.error('Migration failed:', err.message);
  process.exit(1);
}
