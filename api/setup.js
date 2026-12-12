// One-time setup: installs db/schema.sql into the connected database.
//
// Two front doors:
//   GET  /api/setup            → a small page with an Install button (what a host
//                                actually opens in a browser)
//   GET  /api/setup?format=json → machine-readable state
//   POST {pinHash, apply:true} / ?apply=1 → installs the file
//
// Safety:
//   * An empty database installs without a PIN — there is nothing to protect.
//   * A database that already holds data requires the host PIN hash, exactly
//     like the other host-only actions.
//   * db/schema.sql is idempotent and non-destructive, so re-installing never
//     resets scores, proof, roster or progress.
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
  for (const statement of statements) {
    // Fail loudly on the first bad statement; the schema is ordered so earlier
    // statements stay valid and a retry simply continues where it stopped.
    await sqlQuery(statement, []);
  }
  return statements.length;
}

const esc = (value) => String(value ?? '').replace(/[&<>"']/g, (m) => (
  { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m]));

function page(state, message = '') {
  const ready = state.installed && state.crews > 0;
  const rows = [
    ['Database connection', databaseUrl() ? (state.error && !state.installed ? 'found, but unreachable' : 'found') : 'missing', Boolean(databaseUrl())],
    ['Tables and triggers', state.installed ? 'installed' : 'not installed', state.installed],
    ['Art crews seeded', state.installed ? `${state.crews} of 5` : '—', state.crews === 5],
    ['Host PIN', state.hostPinSet ? 'set (default "palette")' : 'not set', state.hostPinSet],
    ['Proof uploads (Blob)', process.env.BLOB_READ_WRITE_TOKEN ? 'connected' : 'not connected — photos/videos will not upload', Boolean(process.env.BLOB_READ_WRITE_TOKEN)],
  ];
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Setup — The Missing Masterpiece</title>
<link rel="stylesheet" href="/art-theme.css">
<style>
 body{font-family:system-ui,-apple-system,'Segoe UI',sans-serif;background:#fbf7ef;color:#231f1a;margin:0;padding:24px}
 main{max-width:640px;margin:0 auto}
 h1{font-size:26px;margin:0 0 4px}p.lede{margin:0 0 20px;color:#6b6157}
 .card{background:#fff;border:1px solid #e6dccb;border-radius:14px;padding:18px;margin-bottom:16px}
 table{width:100%;border-collapse:collapse;font-size:15px}td{padding:8px 0;vertical-align:top}
 td.k{color:#6b6157;width:42%}td.v{font-weight:600}
 .good{color:#1f6b3f}.bad{color:#a83240}
 button{font:inherit;font-weight:700;background:#1f4e79;color:#fff;border:0;border-radius:10px;padding:14px 20px;cursor:pointer;width:100%;font-size:16px}
 button:disabled{opacity:.55;cursor:progress}
 .msg{margin-top:12px;padding:12px;border-radius:10px;font-size:14px;white-space:pre-wrap}
 .msg.ok{background:#eaf6ee;border:1px solid #bfe0cb;color:#17512f}
 .msg.err{background:#fdeef2;border:1px solid #f3c2cb;color:#8c2a36}
 code{background:#f4eee3;padding:2px 5px;border-radius:5px;font-size:13px}
 .links{display:flex;gap:10px;flex-wrap:wrap;margin-top:14px}
 .links a{flex:1;min-width:130px;text-align:center;text-decoration:none;padding:11px;border-radius:10px;background:#fff;border:1px solid #e6dccb;color:#1f4e79;font-weight:700;font-size:14px}
</style></head>
<body><main>
  <h1>🎨 Setup — The Missing Masterpiece</h1>
  <p class="lede">One-time install of the database schema. Safe to run again: it never clears scores, proof, the roster or progress.</p>
  <div class="card">
    <table>${rows.map(([k, v, good]) => `<tr><td class="k">${esc(k)}</td><td class="v ${good ? 'good' : 'bad'}">${esc(v)}</td></tr>`).join('')}</table>
  </div>
  <div class="card">
    <button id="go">${ready ? '🔁 Re-install the schema (safe)' : '⬇️ Install the database schema'}</button>
    <div id="msg" class="msg ${message ? 'ok' : ''}" ${message ? '' : 'hidden'}>${esc(message)}</div>
    <div class="links">
      <a href="/api/health">Health check</a>
      <a href="/play">Play</a>
      <a href="/host">Host</a>
      <a href="/join.html">Join</a>
    </div>
  </div>
  <p class="lede" style="font-size:13px">If the database already has data, the installer asks for the host PIN hash; an empty database installs directly.
  Command line equivalent: <code>curl -X POST "${'$'}HOST/api/setup" -H 'content-type: application/json' -d '{"apply":true}'</code></p>
</main>
<script>
const btn = document.getElementById('go'), msg = document.getElementById('msg');
function show(text, kind) { msg.hidden = false; msg.className = 'msg ' + kind; msg.textContent = text; }
async function readJson(res) {
  const text = await res.text();
  try { return JSON.parse(text); } catch { return { ok: res.ok, error: text.slice(0, 300) || ('Request failed (' + res.status + ')') }; }
}
async function sha256hex(text) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
}
btn.addEventListener('click', async () => {
  btn.disabled = true; show('Installing… this takes a few seconds.', 'ok');
  try {
    let pinHash = '';
    let res = await fetch('/api/setup?format=json', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ apply: true }) });
    let data = await readJson(res);
    if (res.status === 403) {
      const pin = prompt('This database already has data. Enter the host PIN to re-install:');
      if (!pin) { btn.disabled = false; show('Cancelled.', 'err'); return; }
      pinHash = await sha256hex(pin);
      res = await fetch('/api/setup?format=json', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ apply: true, pinHash }) });
      data = await readJson(res);
    }
    if (!res.ok || !data.ok) throw new Error(data.error || ('Request failed (' + res.status + ')'));
    show(data.message + '\\nCrews: ' + data.schema.crews + ' · host PIN seeded: ' + (data.schema.hostPinSet ? 'yes' : 'no'), 'ok');
    setTimeout(() => location.reload(), 2200);
  } catch (error) {
    show('Install failed: ' + (error.message || error), 'err');
    btn.disabled = false;
  }
});
</script></body></html>`;
}

export default async function handler(req, res) {
  if (req.method !== 'GET' && req.method !== 'HEAD' && req.method !== 'POST') return methodNotAllowed(res);

  if (!databaseUrl()) {
    const message = 'No Postgres connection string yet. Connect the Neon database to this project, then redeploy.';
    res.setHeader('content-type', 'text/html; charset=utf-8');
    res.setHeader('cache-control', 'no-store');
    res.statusCode = 503;
    return res.end(page({ installed: false, crews: 0, hostPinSet: false, error: message }, message));
  }

  const url = new URL(req.url, 'http://localhost');
  // Machine callers (fetch with a JSON body) must always get JSON back, even if
  // they forget ?format=json. Browsers submitting the plain form get the page.
  const format = url.searchParams.get('format');
  const wantsJson = format === 'json'
    || (format !== 'html' && String(req.headers['content-type'] || '').includes('application/json'))
    || String(req.headers.accept || '').includes('application/json');

  if (req.method === 'GET' || req.method === 'HEAD') {
    const state = await inspect();
    if (wantsJson) {
      return ok(res, {
        schema: state,
        hint: state.installed
          ? 'The schema is installed. POST {"apply":true,"pinHash":"…"} to re-apply it safely.'
          : 'Open /api/setup in a browser and press Install, or POST {"apply":true}.',
      });
    }
    res.setHeader('content-type', 'text/html; charset=utf-8');
    res.setHeader('cache-control', 'no-store');
    res.statusCode = 200;
    return res.end(page(state));
  }

  // POST
  let body = {};
  try { body = await readBody(req); } catch (error) { return fail(res, 400, error.message); }
  if (url.searchParams.get('apply') !== '1' && body.apply !== true) {
    return fail(res, 400, 'Send {"apply": true} (or POST to /api/setup?apply=1) to install the schema.');
  }

  const before = await inspect();
  // An empty database has no PIN to compare against yet, so it may be installed
  // without one. Anything that already holds data needs the host PIN.
  if (before.installed) {
    const stored = await getSetting('host_pin_sha256');
    if (!verifyPinHash(body.pinHash, stored)) {
      return fail(res, 403, 'This database already has a schema, so re-installing needs the host PIN. Press Install again and enter the PIN.');
    }
  }

  try {
    const applied = await apply();
    const after = await inspect();
    const message = after.crews === 5
      ? `Schema installed: ${applied} statements applied, five art crews seeded. The host PIN is "palette" unless it already existed.`
      : `Applied ${applied} statements, but found ${after.crews} crews. Press Install again to finish seeding.`;
    if (wantsJson) return ok(res, { applied, schema: after, message });
    res.setHeader('content-type', 'text/html; charset=utf-8');
    res.setHeader('cache-control', 'no-store');
    res.statusCode = 200;
    return res.end(page(after, message));
  } catch (error) {
    const message = 'Schema install stopped at: ' + (error.message || String(error));
    if (wantsJson) return fail(res, 500, message);
    res.setHeader('content-type', 'text/html; charset=utf-8');
    res.setHeader('cache-control', 'no-store');
    res.statusCode = 500;
    return res.end(page(await inspect(), message));
  }
}
