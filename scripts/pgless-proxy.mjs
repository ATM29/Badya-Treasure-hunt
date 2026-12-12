// Development-only HTTP endpoint that speaks Neon's SQL-over-HTTP protocol on
// top of PGlite, so the real Vercel Functions can run locally with no cloud
// accounts. Excluded from Vercel by .vercelignore.
//
// POST body (from @neondatabase/serverless):
//   { query, params }            (one statement)  → Neon returns a result object
//   { queries: [{query,params}] } (batch)         → Neon returns { results: [...] }
// Response: { command, fields:[{name,dataTypeID}], rows, rowCount }
import { PGlite } from '../.cache/node_modules/@electric-sql/pglite/dist/index.js';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { join } from 'node:path';

// PGLESS_DATA lets the route tests point at a throwaway directory instead of
// the developer's shared .dev-data/pg database.
const DATA = process.env.PGLESS_DATA ? process.env.PGLESS_DATA : join(process.cwd(), '.dev-data', 'pg');
const STAMP = join(DATA, 'initialized');

let dbPromise = null;
function getDb() {
  if (!dbPromise) dbPromise = boot();
  return dbPromise;
}

async function boot() {
  await mkdir(DATA, { recursive: true });
  const db = new PGlite(DATA);
  await db.waitReady;
  if (!existsSync(STAMP)) {
    const schema = await readFile(join(process.cwd(), 'db', 'schema.sql'), 'utf8');
    await db.exec(schema);
    await writeFile(STAMP, new Date().toISOString());
    console.log('[pgless] Seeded the local database from db/schema.sql');
  }
  return db;
}

export async function resetLocalDatabase() {
  const { rm } = await import('node:fs/promises');
  dbPromise = null;
  await rm(DATA, { recursive: true, force: true });
  return getDb();
}

async function runOne(db, query, params) {
  if (!query || !String(query).trim()) {
    return { command: '', fields: [], rows: [], rowCount: 0 };
  }
  try {
    const result = await db.query(query, params || []);
    const columns = result.fields || [];
    // Neon's HTTP protocol sends every value as text; the client's own pg-type
    // parsers then turn them into numbers, booleans, dates and JSON. Format the
    // values PGlite already parsed back into that same text shape so local
    // results are byte-identical to production.
    const text = (column, value) => {
      if (value === null || value === undefined) return null;
      const id = column.dataTypeID;
      // json / jsonb → JSON text (the client parses it back to an object)
      if (id === 114 || id === 3802) return JSON.stringify(value);
      if (value instanceof Date) {
        const iso = value.toISOString();
        // timestamptz text format: 2026-12-12 22:17:42.144+00
        if (id === 1184) return iso.replace('T', ' ').replace('Z', '+00');
        if (id === 1114) return iso.replace('T', ' ').replace('Z', '');
        if (id === 1082) return iso.slice(0, 10);
        return iso;
      }
      if (Buffer.isBuffer(value)) return id === 17 ? '\\x' + value.toString('hex') : value.toString('utf8');
      if (Array.isArray(value)) return JSON.stringify(value);
      if (typeof value === 'boolean') return value ? 't' : 'f';
      if (typeof value === 'object') return JSON.stringify(value);
      return String(value);
    };
    const rows = (result.rows || []).map(row => columns.map(column => text(column, row[column.name])));
    return {
      command: result.command || '',
      fields: columns.map(field => ({ name: field.name, dataTypeID: field.dataTypeID })),
      rows,
      rowCount: typeof result.rowCount === 'number' ? result.rowCount : (result.affectedRows ?? 0),
    };
  } catch (error) {
    const wrapped = new Error(error.message);
    wrapped.code = error.code || 'XX000';
    wrapped.detail = error.detail || null;
    wrapped.hint = error.hint || null;
    wrapped.position = error.position || null;
    wrapped.severity = error.severity || 'ERROR';
    throw wrapped;
  }
}

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    res.statusCode = 405;
    return res.end();
  }
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  let body;
  try {
    body = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
  } catch {
    res.statusCode = 400;
    res.setHeader('content-type', 'application/json');
    return res.end(JSON.stringify({ message: 'Invalid JSON' }));
  }
  const db = await getDb();
  try {
    if (Array.isArray(body.queries)) {
      const results = [];
      for (const q of body.queries) results.push(await runOne(db, q.query, q.params));
      res.statusCode = 200;
      res.setHeader('content-type', 'application/json');
      return res.end(JSON.stringify({ results }));
    }
    const result = await runOne(db, body.query, body.params);
    res.statusCode = 200;
    res.setHeader('content-type', 'application/json');
    return res.end(JSON.stringify(result));
  } catch (error) {
    res.statusCode = 400;
    res.setHeader('content-type', 'application/json');
    return res.end(JSON.stringify({
      message: error.message,
      code: error.code,
      detail: error.detail,
      hint: error.hint,
      position: error.position,
      severity: error.severity,
    }));
  }
}
