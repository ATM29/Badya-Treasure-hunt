// Local development server: serves the static pages, then hands /api/* to the
// real Vercel Functions. Set DATABASE_URL (and optionally BLOB_READ_WRITE_TOKEN)
// in .env.local. Run with: npm run dev
//
// This file is excluded from the Vercel deployment by .vercelignore; Vercel
// serves api/*.js directly as functions.
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { extname, join, normalize } from 'node:path';
import { pathToFileURL } from 'node:url';
import pgless from './pgless-proxy.mjs';
import blobStub from './blob-stub.mjs';

const root = process.cwd();
const port = Number(process.env.PORT || 4321);

// Tiny .env.local loader (no dependency).
if (existsSync(join(root, '.env.local'))) {
  const text = await readFile(join(root, '.env.local'), 'utf8');
  for (const line of text.split('\n')) {
    const match = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (match && !process.env[match[1]]) process.env[match[1]] = match[2].replace(/^['"]|['"]$/g, '');
  }
}

const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.json': 'application/json',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.ico': 'image/x-icon', '.md': 'text/markdown; charset=utf-8',
  '.cjs': 'text/javascript', '.mjs': 'text/javascript',
};

async function handler(req, res) {
  const url = new URL(req.url, 'http://localhost');
  const pathname = url.pathname;

  // /play and /host rewrites, matching vercel.json.
  let file = decodeURIComponent(pathname);
  if (file === '/') file = '/index.html';
  else if (file === '/play') file = '/game.html';
  else if (file === '/host') file = '/game.html';
  if (file.endsWith('/play')) file += '.html';
  else if (file.endsWith('/host')) file += '.html';

  // Local-only stand-ins for Neon's HTTP endpoint and Vercel Blob.
  if (file === '/sql') return pgless(req, res);
  if (pathname.startsWith('/api/upload')) return blobStub(req, res);
  if (pathname.startsWith('/dev-media/')) return blobStub(req, res);

  if (file.startsWith('/api/')) {
    const name = file.slice(5).replace(/\/$/, '');
    const modulePath = join(root, 'api', name + '.js');
    if (!existsSync(modulePath)) {
      res.writeHead(404, { 'content-type': 'application/json' });
      return res.end(JSON.stringify({ ok: false, error: 'No such API route' }));
    }
    try {
      if (process.env.DATABASE_URL?.startsWith('postgres://local')) {
        const { neonConfig } = await import('@neondatabase/serverless');
        neonConfig.fetchEndpoint = `http://127.0.0.1:${port}/sql`;
        neonConfig.poolQueryViaFetch = true;
      }
      const mod = await import(pathToFileURL(modulePath).href + '?t=' + Date.now());
      return await mod.default(req, res);
    } catch (error) {
      console.error('[api]', error);
      res.writeHead(500, { 'content-type': 'application/json' });
      return res.end(JSON.stringify({ ok: false, error: error.message || 'Server error' }));
    }
  }

  const target = normalize(join(root, file));
  if (!target.startsWith(root) || !existsSync(target)) {
    res.writeHead(404, { 'content-type': 'text/plain' });
    return res.end('Not found');
  }
  const body = await readFile(target);
  res.writeHead(200, { 'content-type': TYPES[extname(target)] || 'application/octet-stream', 'cache-control': 'no-store' });
  res.end(body);
}

if (process.env.DATABASE_URL?.startsWith('postgres://local')) {
  console.log('Local PGlite database mode: seeding db/schema.sql into .dev-data/pg on first use.');
}

createServer(handler).listen(port, '0.0.0.0', () => {
  console.log(`Badya hunt dev server → http://localhost:${port}`);
  console.log(process.env.DATABASE_URL ? 'DATABASE_URL detected.' : 'WARNING: DATABASE_URL is not set. API routes will return 503.');
  console.log(process.env.BLOB_READ_WRITE_TOKEN ? 'BLOB_READ_WRITE_TOKEN detected.' : 'Note: blob uploads need a real Vercel Blob token (use the production site for uploads).');
});
