import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const MIGRATIONS_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), 'migrations');

function listMigrations() {
  return fs.readdirSync(MIGRATIONS_DIR)
    .filter((f) => /^\d{4}_.+\.sql$/.test(f))
    .sort()
    .map((file) => ({ version: Number(file.slice(0, 4)), file }));
}

function latestVersion() {
  const all = listMigrations();
  return all.length ? all[all.length - 1].version : 0;
}

async function currentVersion(db) {
  const table = await db.execute("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'schema_migrations'");
  if (!table.rows.length) return 0;
  const res = await db.execute('SELECT MAX(version) AS v FROM schema_migrations');
  return Number(res.rows[0].v || 0);
}

async function runMigrations(db, log = console.log) {
  await db.execute(`CREATE TABLE IF NOT EXISTS schema_migrations (
    version    INTEGER PRIMARY KEY,
    file       TEXT NOT NULL,
    applied_at TEXT NOT NULL DEFAULT (datetime('now'))
  )`);

  const applied = await currentVersion(db);
  const pending = listMigrations().filter((m) => m.version > applied);

  for (const m of pending) {
    const sql = fs.readFileSync(path.join(MIGRATIONS_DIR, m.file), 'utf8');
    // One script so the whole migration and its version row commit (or roll back) together
    await db.executeMultiple(
      `BEGIN;\n${sql}\nINSERT INTO schema_migrations (version, file) VALUES (${m.version}, '${m.file}');\nCOMMIT;`
    );
    log(`Applied migration ${m.file}`);
  }
  return { from: applied, to: await currentVersion(db), applied: pending.map((m) => m.file) };
}

export { runMigrations, currentVersion, latestVersion };
