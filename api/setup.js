// One-time setup: installs db/schema.sql into the connected database.
//
// Safe by design:
//   * GET without a key only reports what is installed (same shape as /api/health).
//   * Applying requires the host PIN hash, exactly like the other host actions.
//   * db/schema.sql is idempotent and non-destructive, so re-running it never
//     touches scores, proof, roster or progress. An empty database is applied
//     automatically, because there is nothing to protect yet.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { sql, sqlQuery, ok, fail, methodNotAllowed, readBody, getSetting, verifyPinHash, databaseUrl } from '../lib/backend.js';
import { splitSql } from '../lib/schema.js';

const SCHEMA_PATH = join(process.cwd(), 'db', 'schema.sql');

async function inspect() {
  try {
    const teams = await sql`select count(*)::int as n from public.teams`;
    const pin = await sql`select value from public.settings where key = 'host_pin_sha256'`;
    return { installed: true, crews: teams[0]?.n ?? 0, hostPinSet: Boolean(pin[0]?.value), error: null };
  } catch (error) {
    return { installed: false, crews: 0, hostPinSet: false, error: error.message };
  }
}

async function apply() {
  const statements = splitSql(readFileSync(SCHEMA_PATH, 'utf8'));
  const applied = [];
  for (const statement of statements) {
    // Fail loudly on the first bad statement; the schema is ordered so earlier
    // statements stay valid and a retry simply continues.
    await sqlQuery(statement, []);
    applied.push(statement.split('\n')[0].slice(0, 60));
  }
  return { statements: statements.length, applied };
}

export default async function handler(req, res) {
  if (!databaseUrl()) {
    return fail(res, 503, 'No Postgres connection string yet. Connect the Neon database to this project, then retry.');
  }

  if (req.method === 'GET' || req.method === 'HEAD') {
    const state = await inspect();
    return ok(res, {
      schema: state,
      hint: state.installed
        ? 'The schema is installed. POST with the host PIN hash to re-apply it safely.'
        : 'Send POST {"pinHash":"<sha256 of the host PIN>"} to install db/schema.sql.',
    });
  }
  if (req.method !== 'POST') return methodNotAllowed(res);

  let body;
  try { body = await readBody(req); } catch (error) { return fail(res, 400, error.message); }

  const before = await inspect();
  // An empty database has no PIN to compare against yet, so it may be installed
  // without one. Anything that already holds data needs the host PIN.
  if (before.installed) {
    const stored = await getSetting('host_pin_sha256');
    if (!verifyPinHash(body.pinHash, stored)) {
      return fail(res, 403, 'This database already has a schema. Send {"pinHash": "<sha256 of the host PIN>"} to re-apply it.');
    }
  }

  try {
    const result = await apply();
    const after = await inspect();
    return ok(res, {
      applied: result.statements,
      schema: after,
      message: after.crews === 5
        ? 'Schema installed: five art crews seeded, host PIN set to "palette" unless it already existed.'
        : `Schema applied, but found ${after.crews} crews. Re-run to finish seeding.`,
    });
  } catch (error) {
    return fail(res, 500, 'Schema install stopped at: ' + (error.message || String(error)));
  }
}
