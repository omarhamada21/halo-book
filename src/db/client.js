import { createClient } from '@libsql/client';
import { isProduction } from '../config/env.js';

// The default must never point at mimirmarking.db: that file holds the legacy (pre-tenancy) schema.
const tursoUrl = process.env.TURSO_DATABASE_URL || (isProduction ? null : 'file:halo-v2.db');
if (!tursoUrl) {
  throw new Error('FATAL CONFIGURATION ERROR: TURSO_DATABASE_URL must be set in production.');
}
const tursoAuthToken = process.env.TURSO_AUTH_TOKEN || '';

const db = createClient({
  url: tursoUrl,
  authToken: tursoAuthToken
});

export { tursoUrl, tursoAuthToken, db };
