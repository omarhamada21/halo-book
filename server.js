import { port } from './src/config/env.js';
import { initDatabase } from './src/db/initDatabase.js';
import { app } from './src/app.js';

// Network blips (e.g. a timed-out connection to Turso) are retried; real problems such as a
// wrong schema version fail immediately with their own message.
const STARTUP_RETRY_DELAYS_MS = [2000, 4000, 8000, 15000];

function isNetworkError(err) {
  return /fetch failed|ECONNRESET|ETIMEDOUT|ENOTFOUND|EAI_AGAIN|UND_ERR/i.test(
    `${err && err.message} ${err && err.cause && (err.cause.code || err.cause.message)}`
  );
}

async function initDatabaseWithRetry() {
  for (let attempt = 0; ; attempt++) {
    try {
      return await initDatabase();
    } catch (err) {
      const delay = STARTUP_RETRY_DELAYS_MS[attempt];
      if (!isNetworkError(err) || delay === undefined) throw err;
      const reason = err.cause ? (err.cause.code || err.cause.message) : err.message;
      console.warn(`Database not reachable (${reason}). Retrying in ${delay / 1000}s... (${attempt + 1}/${STARTUP_RETRY_DELAYS_MS.length})`);
      await new Promise((resolve) => setTimeout(resolve, delay));
    }
  }
}

try {
  await initDatabaseWithRetry();
} catch (err) {
  const reason = err.cause ? ` (${err.cause.code || err.cause.message})` : '';
  console.error(`Database initialization error: ${err.message}${reason}`);
  if (isNetworkError(err)) {
    console.error('Could not reach the database after several tries. Check your internet connection, or use a local database by commenting out TURSO_DATABASE_URL and TURSO_AUTH_TOKEN in .env.');
  }
  process.exit(1);
}

app.listen(port, () => {
  console.log(`Mimir Marking Server running on port ${port}`);
});
