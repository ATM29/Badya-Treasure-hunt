// GET /api/health — deployment diagnostics for the host, safe to be public.
// Reports only which environment variables exist (never their values), whether
// the schema is installed, and which page routes resolve. Use it from a phone
// on game day instead of guessing why a page says "Could not refresh".
import { sql, ok, methodNotAllowed, databaseUrl } from '../lib/backend.js';

const DB_VARS = ['DATABASE_URL', 'POSTGRES_URL', 'NEON_DATABASE_URL', 'STORAGE_URL',
  'STORAGE_POSTGRES_URL', 'POSTGRES_PRISMA_URL', 'DATABASE_URL_UNPOOLED', 'POSTGRES_URL_NON_POOLING'];

export default async function handler(req, res) {
  if (req.method !== 'GET' && req.method !== 'HEAD') return methodNotAllowed(res);
  const present = DB_VARS.filter((name) => Boolean(process.env[name]));
  const body = {
    ok: true,
    database: { configured: Boolean(databaseUrl()), variablesFound: present, variablesAccepted: DB_VARS },
    blob: { configured: Boolean(process.env.BLOB_READ_WRITE_TOKEN) },
    schema: { installed: false, crews: 0, hostPinSet: false },
    error: null,
  };

  if (body.database.configured) {
    try {
      const teams = await sql`select count(*)::int as n from public.teams`;
      const pin = await sql`select value from public.settings where key = 'host_pin_sha256'`;
      body.schema = { installed: true, crews: teams[0]?.n ?? 0, hostPinSet: Boolean(pin[0]?.value) };
    } catch (error) {
      // Connected but unusable: wrong branch, missing schema, bad password.
      body.schema = { installed: false, crews: 0, hostPinSet: false, error: error.message };
    }
  } else {
    body.error = 'No Postgres connection string is set. In Vercel open Storage → Create Database → Neon, connect it to this project, then redeploy.';
  }

  if (body.database.configured && !body.schema.installed) {
    body.error = 'The database is reachable but db/schema.sql has not been run. Open the Neon SQL Editor and run the whole file, then reload.';
  } else if (body.schema.installed && body.schema.crews === 0) {
    body.error = 'The teams table is empty. Re-run db/schema.sql — it seeds the five art crews.';
  } else if (!body.blob.configured) {
    body.error = 'Photo and video uploads will fail until a Vercel Blob store is connected to this project.';
  }

  res.setHeader('cache-control', 'no-store');
  return ok(res, body);
}
