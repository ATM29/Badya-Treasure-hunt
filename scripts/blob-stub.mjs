// Development-only stand-in for Vercel Blob's browser upload handshake.
// The deployed site uses the real api/upload + api/upload-token pair; this stub
// lets the local dev server accept "uploads" so UI flows can be tested without
// a Blob store. It accepts the handshake and stores files in .dev-media/, then
// serves them from /dev-media/<path>. Never deployed (.vercelignore).
import { mkdir, writeFile, readFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { join, normalize, extname } from 'node:path';

const store = join(process.cwd(), '.dev-media');

const TYPES = { '.mov': 'video/quicktime', '.mp4': 'video/mp4', '.webm': 'video/webm', '.jpg': 'image/jpeg', '.png': 'image/png', '.jpeg': 'image/jpeg' };

export default async function handler(req, res) {
  const url = new URL(req.url, 'http://localhost');
  res.setHeader('cache-control', 'no-store');

  // Local stand-in for the Blob handshake. The page probes /api/upload with
  // HEAD: a JSON {devStub:true} reply tells it to POST the raw file to
  // /dev-media/upload instead of talking to blob.vercel-storage.com.
  if (url.pathname === '/api/upload-token' || url.pathname === '/api/upload') {
    res.setHeader('content-type', 'application/json');
    if (req.method === 'HEAD') {
      res.statusCode = 204;
      res.setHeader('x-dev-blob-stub', '1');
      res.end();
      return;
    }
    return res.end(JSON.stringify({ ok: true, devStub: true, uploadUrl: '/dev-media/upload' }));
  }

  if (url.pathname === '/dev-media/upload' && req.method === 'POST') {
    const pathname = url.searchParams.get('pathname') || 'proof/dev/upload.bin';
    const file = normalize(join(store, pathname));
    if (!file.startsWith(store)) {
      res.statusCode = 400;
      res.setHeader('content-type', 'application/json');
      return res.end(JSON.stringify({ error: 'Invalid pathname' }));
    }
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const bytes = Buffer.concat(chunks);
    await mkdir(join(file, '..'), { recursive: true });
    await writeFile(file, bytes);
    const publicPath = '/dev-media/' + pathname.split('/').map(encodeURIComponent).join('/');
    res.setHeader('content-type', 'application/json');
    return res.end(JSON.stringify({ url: publicPath, pathname, size: bytes.length }));
  }

  if (url.pathname.startsWith('/dev-media/') && req.method !== 'POST') {
    const file = normalize(join(store, decodeURIComponent(url.pathname.slice('/dev-media/'.length))));
    if (!file.startsWith(store) || !existsSync(file)) {
      res.statusCode = 404;
      return res.end('Not found');
    }
    res.setHeader('content-type', TYPES[extname(file)] || 'application/octet-stream');
    return res.end(await readFile(file));
  }

  res.statusCode = 404;
  res.end();
}

export async function saveDevMedia(pathname, bytes) {
  const file = join(store, pathname.replace(/^\/+/, ''));
  await mkdir(join(file, '..'), { recursive: true });
  await writeFile(file, bytes);
  return '/dev-media/' + pathname.replace(/^\/+/, '');
}
