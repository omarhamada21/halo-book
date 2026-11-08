import { port } from './src/config/env.js';
import { initDatabase } from './src/db/initDatabase.js';
import { app } from './src/app.js';

try {
  await initDatabase();
} catch (err) {
  console.error('Database initialization error:', err.message);
  process.exit(1);
}

app.listen(port, () => {
  console.log(`Mimir Marking Server running on port ${port}`);
});
