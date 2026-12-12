// Neon Postgres + Vercel Blob helpers shared by every API route.
// Secrets live only in Vercel/Firebase-equivalent env vars — never in the pages.
import { neon, neonConfig } from '@neondatabase/serverless';
import { createHash, timingSafeEqual } from 'node:crypto';

// Neon's Vercel integration has used several variable names over time
// (DATABASE_URL, POSTGRES_URL, NEON_DATABASE_URL, STORAGE_DATABASE_URL and the
// *_POSTGRES_URL / *_DATABASE_URL prefixed forms). Accept all of them, preferring
// the pooled connection string, so the project works whichever one is injected.
const DB_VARS = ['DATABASE_URL', 'POSTGRES_URL', 'NEON_DATABASE_URL', 'STORAGE_URL',
  'STORAGE_POSTGRES_URL', 'POSTGRES_PRISMA_URL', 'DATABASE_URL_UNPOOLED', 'POSTGRES_URL_NON_POOLING'];

export function databaseUrl() {
  for (const name of DB_VARS) {
    const value = process.env[name];
    if (value && /^postgres(ql)?:\/\//.test(value)) return value;
  }
  return null;
}

export function dbConfigured() {
  return Boolean(databaseUrl());
}

export function blobConfigured() {
  return Boolean(process.env.BLOB_READ_WRITE_TOKEN);
}

// One Neon client per process. Neon's HTTP driver opens no sockets, which is
// ideal for stateless serverless invocations. In local development the same
// driver is pointed at scripts/pgless-proxy.mjs, which speaks Neon's HTTP
// protocol on top of PGlite (no external database needed).
function client() {
  const url = databaseUrl();
  if (!url) {
    const err = new Error('The database is not configured yet. In Vercel, open Storage, connect (or create) a Neon database for this project, then redeploy.');
    err.status = 503;
    throw err;
  }
  const local = url.startsWith('postgres://local');
  if (!globalThis.__badyaSql) {
    if (local) {
      // Local development: send Neon HTTP queries to scripts/pgless-proxy.mjs.
      const parsed = new URL(url);
      neonConfig.fetchEndpoint = `http://${parsed.host}/sql`;
      neonConfig.poolQueryViaFetch = true;
    }
    globalThis.__badyaSql = neon(url);
  }
  // Local mode: the PGlite proxy returns JSON text, which Neon's client would
  // otherwise treat as already-parsed rows. Parse it back into real rows.
  const decode = (promise) => (local
    ? promise.then((result) => (typeof result === 'string' ? JSON.parse(result) : result))
    : promise);
  return { tag: globalThis.__badyaSql, local, decode };
}

// Tagged template: sql`select ...` — used by every route.
export function sql(strings, ...values) {
  const { tag, decode } = client();
  return decode(tag(strings, ...values));
}

// Same helper shape the Neon client itself exposes: sql.query(text, params).
// Kept as a named export so modules that prefer text queries can import it.
export function sqlQuery(query, params = []) {
  const { tag, decode } = client();
  return decode(tag.query(query, params));
}

// Convenience for callers that want the text form under a clearer name.
export async function rows(query, params = []) {
  return sqlQuery(query, params);
}

const TEAM_COLUMNS = ['id', 'name', 'color', 'mascot', 'god', 'chant'];

export function json(res, status, body) {
  res.statusCode = status;
  res.setHeader('content-type', 'application/json; charset=utf-8');
  res.setHeader('cache-control', 'no-store');
  res.end(JSON.stringify(body));
}

export function ok(res, body = {}) {
  return json(res, 200, { ok: true, ...body });
}

export function fail(res, status, message, extra = {}) {
  return json(res, status, { ok: false, error: message, ...extra });
}

export function methodNotAllowed(res) {
  return fail(res, 405, 'Method not allowed');
}

export async function readBody(req) {
  const chunks = [];
  for await (const chunk of req) chunks.push(typeof chunk === 'string' ? Buffer.from(chunk) : chunk);
  const raw = Buffer.concat(chunks).toString('utf8');
  if (!raw) return {};
  try {
    return JSON.parse(raw);
  } catch {
    const err = new Error('Invalid JSON body');
    err.status = 400;
    throw err;
  }
}

// Re-throw a database error with the database's own message so hosts see the
// same readable reasons as the original Supabase build.
export function dbError(error) {
  const message = error?.message || String(error);
  const err = new Error(message);
  err.status = error?.status || 500;
  err.code = error?.code;
  return err;
}

export function sha256(text) {
  return createHash('sha256').update(String(text)).digest('hex');
}

// Host-only routes are gated by the same PIN hash the pages compare against.
// The PIN itself never travels: pages send `pinHash`, the hex they hashed locally.
export function verifyPinHash(candidate, stored) {
  if (!candidate || !stored) return false;
  const a = Buffer.from(String(candidate), 'utf8');
  const b = Buffer.from(String(stored), 'utf8');
  return a.length === b.length && timingSafeEqual(a, b);
}

export async function getSetting(key) {
  const found = await sql`select value from public.settings where key = ${key}`;
  return found[0]?.value ?? null;
}

export async function huntStarted() {
  const value = await getSetting('hunt_started_at');
  return Boolean(value);
}

// JSON payload assembled for the browser. Team metadata never changes during a
// hunt, so this shape keeps the client simple.
export async function snapshotPayload(extra = {}) {
  const [teams, players, progress, meta, events, settings, finishes, missions, broadcastState] = await Promise.all([
    sql`select id,name,color,mascot,god,chant from public.teams order by name`,
    sql`select id,name,team_id,created_at from public.players order by created_at`,
    sql`select * from public.art_stops`,
    sql`select * from public.game_meta`,
    sql`select id,team_id,stop_number,points,description,created_at,broadcast_id from public.score_events order by created_at`,
    sql`select key,value from public.settings`,
    sql`select finish_order,team_id,finished_at from public.finishes order by finish_order`,
    sql`select * from public.secret_missions`,
    sql`select jsonb_build_object(
             'server_now', clock_timestamp(),
             'broadcasts', coalesce((select jsonb_agg(b order by b.created_at) from public.host_broadcasts b), '[]'::jsonb),
             'responses', coalesce((select jsonb_agg(r) from public.broadcast_responses r), '[]'::jsonb)
           ) as state`,
  ]);
  const settingsObject = {};
  for (const row of settings) settingsObject[row.key] = row.value;
  return {
    teams,
    players,
    progress,
    meta,
    events,
    settings: settingsObject,
    finishes,
    missions,
    broadcastState: broadcastState[0]?.state ?? null,
    // Proof uploads need a Blob store; the phone asks before recording so a
    // crew is never told to film something it cannot hand in.
    uploads: { configured: blobConfigured() },
    ...extra,
  };
}
