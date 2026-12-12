// In-process harness for the real Vercel Functions.
// Boots one temporary PGlite database, points lib/backend.js at it through the
// Neon HTTP protocol (scripts/pgless-proxy.mjs, unmodified), then invokes the
// api/*.js default exports with Node's own req/res streams. No ports, no
// network, no reuse of .dev-data — every run starts from db/schema.sql.
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { Readable } from 'node:stream';
import { createServer } from 'node:http';

export const sha256 = (text) => createHash('sha256').update(String(text)).digest('hex');

let tmpdirPath = null;
const modules = new Map();

function fakeResponse() {
  const chunks = [];
  const headers = new Map();
  return {
    statusCode: 200,
    setHeader(name, value) { headers.set(name.toLowerCase(), value); },
    getHeader(name) { return headers.get(name.toLowerCase()); },
    write(chunk) { chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)); return true; },
    end(chunk) {
      if (chunk !== undefined) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
      this.finished = true;
    },
    get body() { return Buffer.concat(chunks).toString('utf8'); },
  };
}

async function invoke(path, { method = 'GET', body, headers = {} } = {}) {
  const route = path.split('?')[0]; // ?format=json and friends are query strings
  if (!modules.has(route)) {
    const file = route.slice('/api/'.length); // no extension here: ESM needs one
    const mod = await import(`../api/${file}.js`);
    modules.set(route, mod.default);
  }
  const handler = modules.get(route);
  const raw = body === undefined ? [] : [Buffer.from(JSON.stringify(body))];
  const req = Readable.from(raw);
  req.method = method;
  req.url = path;
  // fetch() sets this automatically when a body is stringified; mirror it.
  req.headers = { ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...headers };
  const res = fakeResponse();
  await handler(req, res);
  let parsed = null;
  try { parsed = JSON.parse(res.body || 'null'); } catch { parsed = null; }
  return { status: res.statusCode, headers: res.headers ?? {}, body: parsed, raw: res.body };
}


export async function startHarness() {
  tmpdirPath = await mkdtemp(join(tmpdir(), 'badya-api-'));
  process.env.PGLESS_DATA = join(tmpdirPath, 'pg');
  const { default: proxy } = await import('../scripts/pgless-proxy.mjs');

  // A real loopback socket is the only reliable transport: the Neon client
  // captures fetch/undici internals, so an in-process stub is not enough. The
  // server does nothing but forward POSTs to the same proxy the dev server uses.
  const server = createServer((req, res) => {
    if (req.method === 'POST' && req.url === '/sql') return proxy(req, res);
    res.statusCode = 404;
    res.end();
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();

  // Same shape as .env.local: backend.js derives the endpoint from this URL.
  process.env.DATABASE_URL = `postgres://local@127.0.0.1:${port}/badya`;
  delete globalThis.__badyaSql;

  // The proxy seeds db/schema.sql into the empty directory on first query.
  const seeded = await call('/api/snapshot');
  if (!seeded.body?.teams?.length) throw new Error('Schema seed failed: ' + seeded.raw);

  return {
    close: async () => {
      await new Promise((resolve) => server.close(resolve));
      await rm(tmpdirPath, { recursive: true, force: true }).catch(() => {});
    },
  };
}

export const call = invoke;
