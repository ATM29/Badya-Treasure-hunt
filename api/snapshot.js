// GET /api/snapshot — every table the phone game needs, plus server time.
// Reads only. Writes go through the specific action routes so the database
// triggers stay the single source of trust, exactly like the original build.
import { sql, ok, fail, methodNotAllowed, snapshotPayload, dbConfigured } from '../lib/backend.js';

const NO_STORE = { 'cache-control': 'no-store' };

export default async function handler(req, res) {
  if (req.method !== 'GET') return methodNotAllowed(res);
  if (!dbConfigured()) {
    return fail(res, 503, 'The database is not configured yet. In Vercel, add the Neon DATABASE_URL environment variable (START-HERE.md → Connect the database).');
  }
  try {
    const payload = await snapshotPayload();
    res.setHeader('cache-control', NO_STORE['cache-control']);
    return ok(res, payload);
  } catch (error) {
    return fail(res, error.status || 500, error.message || 'Could not read the game state');
  }
}
