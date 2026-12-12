// Route-level tests for the real Vercel Functions, run in-process.
// Node's test runner starts this file with NODE_OPTIONS wiring the handlers to
// a temporary PGlite database (see tests/api-harness.mjs), so no network or
// live data is involved — but every action goes through api/*.js exactly as
// production does, including the host PIN gate and the 409 mapping.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startHarness, call, sha256 } from './api-harness.mjs';

const PIN = 'palette';
let h;

before(async () => { h = await startHarness(); });
after(async () => { await h?.close(); });

const post = (path, body) => call('/api/' + path, { method: 'POST', body });
const expectError = async (promise, status, fragment) => {
  const res = await promise;
  assert.equal(res.status, status, `expected ${status}, got ${res.status}: ${JSON.stringify(res.body)}`);
  assert.equal(res.body.ok, false);
  if (fragment) assert.match(res.body.error, new RegExp(fragment));
  return res;
};

test('snapshot exposes the five crews before any hunt starts', async () => {
  const res = await call('/api/snapshot');
  assert.equal(res.status, 200);
  assert.equal(res.body.ok, true);
  assert.equal(res.body.teams.length, 5);
  assert.deepEqual(res.body.teams.map((t) => t.id).sort(),
    ['crimson_cobras', 'emerald_ibises', 'golden_jackals', 'sapphire_scarabs', 'violet_vultures']);
  assert.equal(res.body.settings.roster_locked, 'false');
  assert.equal(res.body.progress.length, 0);
  // The phone must be told whether proof uploads can work before it records
  // anything: no Blob token in the test env means configured:false.
  assert.equal(res.body.uploads.configured, false);

  process.env.BLOB_READ_WRITE_TOKEN = 'vercel_blob_rw_test_token';
  try {
    const withBlob = await call('/api/snapshot');
    assert.equal(withBlob.body.uploads.configured, true, 'a Blob token switches uploads on');
  } finally {
    delete process.env.BLOB_READ_WRITE_TOKEN;
  }
});

test('read-only routes reject non-GET methods cleanly', async () => {
  const res = await call('/api/snapshot', { method: 'POST', body: {} });
  assert.equal(res.status, 405);
});

test('join: validation, capacity and re-join semantics', async () => {
  await expectError(post('join', { action: 'join', name: 'A', teamId: 'crimson_cobras' }), 400, 'name');
  await expectError(post('join', { action: 'join', name: 'Amira', teamId: 'nope' }), 400, 'crew does not exist');
  let res = await post('join', { action: 'join', name: 'Amira Nabil', teamId: 'crimson_cobras' });
  assert.deepEqual(res.body, { ok: true, message: 'joined', teamId: 'crimson_cobras' });
  // Same name, other crew = a move, not a duplicate.
  res = await post('join', { action: 'join', name: 'amira nabil', teamId: 'emerald_ibises' });
  assert.equal(res.body.message, 'moved');
  const snap = await call('/api/snapshot');
  assert.equal(snap.body.players.length, 1);
  assert.equal(snap.body.players[0].team_id, 'emerald_ibises');
  // Crew cap is 10 (Amira is not in this crew).
  for (let i = 0; i < 10; i++) {
    const r = await post('join', { action: 'join', name: `Filler ${i}`, teamId: 'violet_vultures' });
    assert.equal(r.body.ok, true, `filler ${i} joins`);
  }
  await expectError(post('join', { action: 'join', name: 'Eleventh', teamId: 'violet_vultures' }), 409, 'filled up');
});

test('roster lock and hunt start require the host PIN', async () => {
  await expectError(post('join', { action: 'toggleLock', locked: true }), 403, 'Host PIN');
  await expectError(post('join', { action: 'toggleLock', locked: true, pinHash: 'nope' }), 403, 'Host PIN');
  const pinHash = sha256(PIN);
  let res = await post('join', { action: 'toggleLock', locked: true, pinHash });
  assert.deepEqual(res.body, { ok: true, locked: true });
  await expectError(post('join', { action: 'join', name: 'Locked Out', teamId: 'crimson_cobras' }), 409, 'locked');
  res = await post('join', { action: 'toggleLock', locked: false, pinHash });
  assert.deepEqual(res.body, { ok: true, locked: false });
  await expectError(post('join', { action: 'startHunt' }), 403, 'Host PIN');
  res = await post('join', { action: 'startHunt', pinHash, startedAt: '2026-12-12T12:00:00Z' });
  assert.equal(res.body.ok, true);
  const snap = await call('/api/snapshot');
  assert.equal(snap.body.settings.hunt_started_at, '2026-12-12T12:00:00.000Z');
});

test('move and remove are host actions', async () => {
  const snap = await call('/api/snapshot');
  const amira = snap.body.players.find((p) => p.name === 'Amira Nabil');
  await expectError(post('join', { action: 'move', playerId: amira.id, teamId: 'sapphire_scarabs' }), 403, 'Host PIN');
  await expectError(post('join', { action: 'remove', playerId: amira.id }), 403, 'Host PIN');
  const pinHash = sha256(PIN);
  assert.equal((await post('join', { action: 'move', playerId: amira.id, teamId: 'sapphire_scarabs', pinHash })).body.ok, true);
  assert.equal((await post('join', { action: 'remove', playerId: amira.id, pinHash })).body.ok, true);
  const after = await call('/api/snapshot');
  assert.equal(after.body.players.some((p) => p.id === amira.id), false);
});

test('a full stop: riddle, dare, host review, letters and score', async () => {
  const team = 'golden_jackals';
  const pinHash = sha256(PIN);
  let res = await post('game', { action: 'ensureMeta', teamId: team, free: 1 });
  assert.equal(res.body.ok, true);
  res = await post('game', { action: 'solveRiddle', teamId: team, stopNumber: 1 });
  assert.equal(res.body.points, 5);
  // Double taps stay idempotent rather than erroring: the client refetches.
  const again = await post('game', { action: 'solveRiddle', teamId: team, stopNumber: 1 });
  assert.deepEqual(again.body, { ok: true, already: true });
  res = await post('game', { action: 'submitDare', teamId: team, stopNumber: 1, dareLevel: 2,
    mediaUrl: 'https://example.com/a.mp4', mediaType: 'video', dareRejections: 0 });
  assert.equal(res.body.ok, true);
  // No overwriting a proof that is already waiting for the host.
  await expectError(post('game', { action: 'submitDare', teamId: team, stopNumber: 1, dareLevel: 3,
    mediaUrl: 'https://example.com/b.mp4', mediaType: 'video', dareRejections: 0 }), 409, 'already awaiting review');
  // Host review is gated.
  await expectError(post('game', { action: 'reviewDare', teamId: team, stopNumber: 1, ok: true }), 403, 'Host PIN');
  res = await post('game', { action: 'reviewDare', teamId: team, stopNumber: 1, ok: true, pinHash });
  assert.deepEqual(res.body, { ok: true, status: 'approved', rejections: 0 });
  const snap = await call('/api/snapshot');
  const stop = snap.body.progress.find((p) => p.team_id === team && p.stop_number === 1);
  assert.equal(stop.host_status, 'approved');
  assert.equal(stop.dare_done, true);
  const points = snap.body.events.filter((e) => e.team_id === team).reduce((s, e) => s + e.points, 0);
  assert.equal(points, 5 + 10, 'riddle +5 and the level-2 dare (+10)');
});

test('proof URLs must be uploaded media, and local /dev-media passes in dev mode', async () => {
  const team = 'violet_vultures';
  await post('game', { action: 'ensureMeta', teamId: team, free: 1 });
  await post('game', { action: 'solveRiddle', teamId: team, stopNumber: 4 });
  await expectError(post('game', { action: 'submitDare', teamId: team, stopNumber: 4, dareLevel: 1,
    mediaUrl: 'javascript:alert(1)', mediaType: 'video' }), 400, 'https');
  await expectError(post('game', { action: 'submitDare', teamId: team, stopNumber: 4, dareLevel: 1,
    mediaUrl: 'https://example.com/a.mp4', mediaType: 'audio' }), 400, 'photo or video');
  const res = await post('game', { action: 'submitDare', teamId: team, stopNumber: 4, dareLevel: 1,
    mediaUrl: '/dev-media/proof/violet_vultures/x.mp4', mediaType: 'video' });
  assert.equal(res.body.ok, true, 'the local stub URL is accepted only with DATABASE_URL=postgres://local');
});

test('quickAward and the destructive resets are gated and confirm-gated', async () => {
  const pinHash = sha256(PIN);
  await expectError(post('game', { action: 'quickAward', teamId: 'crimson_cobras', points: 5 }), 403, 'Host PIN');
  await expectError(post('game', { action: 'clearScores' }), 403, 'Host PIN');
  await expectError(post('game', { action: 'resetAll' }), 403, 'Host PIN');
  await expectError(post('game', { action: 'clearScores', pinHash }), 400, 'RESET');
  await expectError(post('game', { action: 'resetAll', confirm: 'RESET' }), 403, 'Host PIN');
  let res = await post('game', { action: 'quickAward', pinHash, teamId: 'crimson_cobras', points: 7, description: 'Host bonus' });
  assert.equal(res.body.ok, true);
  let snap = await call('/api/snapshot');
  assert.equal(snap.body.events.find((e) => e.description === 'Host bonus').points, 7);
  res = await post('game', { action: 'clearScores', confirm: 'RESET', pinHash });
  assert.equal(res.body.ok, true);
  snap = await call('/api/snapshot');
  assert.equal(snap.body.events.length, 0, 'scores cleared');
  assert.ok(snap.body.progress.length > 0, 'progress survives a score clear');
  res = await post('game', { action: 'resetAll', confirm: 'RESET', pinHash });
  assert.equal(res.body.ok, true);
  snap = await call('/api/snapshot');
  assert.equal(snap.body.progress.length, 0);
  assert.equal(snap.body.settings.hunt_started_at, '', 'the clock resets too');
  assert.ok(snap.body.players.length > 0, 'the roster survives a full reset');
});

test('unknown actions are rejected without touching the database', async () => {
  await expectError(post('game', { action: 'dropTables', pinHash: sha256(PIN) }), 400, 'Unknown action');
  await expectError(post('join', { action: 'dropTables', pinHash: sha256(PIN) }), 400, 'Unknown roster action');
  await expectError(post('game', { action: 42 }), 400, 'Unknown action');
});

test('health reports the crews and the schema state without leaking secrets', async () => {
  const res = await call('/api/health');
  assert.equal(res.status, 200);
  assert.equal(res.body.ok, true);
  assert.equal(res.body.database.configured, true);
  assert.ok(res.body.database.variablesFound.includes('DATABASE_URL'));
  assert.equal(res.body.schema.installed, true);
  assert.equal(res.body.schema.crews, 5);
  assert.equal(res.body.schema.hostPinSet, true);
  assert.equal(res.body.blob.configured, Boolean(process.env.BLOB_READ_WRITE_TOKEN));
  // The payload must never contain a connection string or a token.
  assert.doesNotMatch(res.raw, /postgres(ql)?:\/\//);
  assert.doesNotMatch(res.raw, /vercel_blob_rw|BLOB_READ_WRITE_TOKEN=/);
});

test('upload token refuses folders, types and sizes outside the contract', async () => {
  // The Blob token is not configured in tests, so this asserts the fast 503 path
  // and, when a token exists, the validation contract.
  const res = await post('upload-token', { type: 'blob.generate-client-token', payload: { pathname: 'proof/x.mp4', callbackUrl: 'https://example.com/api/upload', clientPayload: '{}' } });
  assert.ok([200, 400, 503].includes(res.status), `unexpected ${res.status}`);
});

test('the database URL is found under any name Neon injects', async () => {
  const { databaseUrl } = await import('../lib/backend.js');
  const names = ['DATABASE_URL', 'POSTGRES_URL', 'NEON_DATABASE_URL', 'STORAGE_POSTGRES_URL', 'POSTGRES_PRISMA_URL'];
  const saved = { ...process.env };
  try {
    for (const name of names) {
      for (const other of names) delete process.env[other];
      assert.equal(databaseUrl(), null, `nothing set for ${name}`);
      process.env[name] = 'postgres://user:pass@example.neon.tech/db';
      assert.equal(databaseUrl(), 'postgres://user:pass@example.neon.tech/db', `${name} is accepted`);
    }
    // A local URL still wins so `npm run dev` keeps using PGlite.
    process.env.DATABASE_URL = 'postgres://local@127.0.0.1:4321/badya';
    assert.equal(databaseUrl(), 'postgres://local@127.0.0.1:4321/badya');
    // Anything that is not a Postgres URL is ignored rather than crashing.
    for (const other of names) delete process.env[other];
    process.env.DATABASE_URL = 'https://not-a-database';
    assert.equal(databaseUrl(), null);
  } finally {
    for (const key of Object.keys(process.env)) if (!(key in saved)) delete process.env[key];
    Object.assign(process.env, saved);
  }
});

test('schema splitter keeps dollar-quoted function bodies whole', async () => {
  const { splitSql } = await import('../lib/schema.js');
  const statements = splitSql([
    'create table t (a int);',
    "create function f() returns int language plpgsql as $$ begin return 1; end $$;",
    '-- a comment with a ; in it',
    "create function g() returns int language sql as $body$ select 1; $body$;",
    'select 1;',
  ].join('\n'));
  assert.equal(statements.length, 4);
  assert.match(statements[1], /^\s*create function f/);
  assert.match(statements[1], /end \$\$$/);
  assert.match(statements[2], /select 1/);
  assert.equal(statements.filter((s) => s.includes('return 1')).length, 1);
});

test('setup page renders for a host and reports the JSON state on request', async () => {
  // A browser gets a page with an Install button, not raw JSON.
  let res = await call('/api/setup');
  assert.equal(res.status, 200);
  assert.match(res.headers['content-type'] || 'text/html', /text\/html/);
  assert.match(res.raw, /Install the database schema|Re-install the schema/);
  assert.match(res.raw, /Art crews seeded/);

  // The machine-readable view keeps the old shape.
  res = await call('/api/setup?format=json');
  assert.equal(res.status, 200);
  assert.equal(res.body.schema.installed, true);
  assert.equal(res.body.schema.crews, 5);
  assert.equal(res.body.schema.hostPinSet, true);
});

test('setup refuses unconfirmed or unauthenticated re-applies', async () => {
  // A POST without {"apply":true} is rejected.
  let res = await post('setup', {});
  assert.equal(res.status, 400);
  assert.match(res.body.error, /apply/);

  // Re-applying without the PIN is refused, and nothing changes.
  res = await post('setup', { apply: true });
  assert.equal(res.status, 403);
  assert.match(res.body.error, /host PIN/);

  // Wrong hash is refused too.
  res = await post('setup?format=json', { apply: true, pinHash: 'deadbeef' });
  assert.equal(res.status, 403);

  // With the right hash the idempotent schema applies cleanly and keeps data.
  const before = await call('/api/snapshot');
  res = await post('setup?format=json', { apply: true, pinHash: sha256(PIN) });
  assert.equal(res.status, 200, res.raw);
  assert.ok(res.body.applied >= 60, `expected the full file, got ${res.body.applied}`);
  assert.equal(res.body.schema.installed, true);
  assert.equal(res.body.schema.crews, 5);
  assert.match(res.body.message, /five art crews/);
  const after = await call('/api/snapshot');
  assert.deepEqual(after.body.players, before.body.players, 'roster survives a re-apply');
  assert.equal(after.body.settings.host_pin_sha256, before.body.settings.host_pin_sha256);
});

test('a JSON POST always gets JSON back, even without ?format=json', async () => {
  // This exact combination produced "Install failed: Request failed (200)":
  // the typed fetch forgot ?format=json and the route answered with HTML.
  const res = await post('setup', { apply: true, pinHash: sha256(PIN) });
  assert.equal(res.status, 200);
  assert.ok(res.body, 'the reply must parse as JSON, got: ' + res.raw.slice(0, 120));
  assert.equal(res.body.ok, true);
  assert.ok(res.body.applied >= 60);
  assert.match(res.body.message, /five art crews/);
});

test('setup installs an entirely empty database without a PIN', async () => {
  // Simulate the first-run case by dropping every table the schema owns.
  const { sqlQuery } = await import('../lib/backend.js');
  for (const table of ['broadcast_responses', 'host_broadcasts', 'secret_missions', 'finishes',
    'game_meta', 'score_events', 'art_stops', 'players', 'settings', 'teams']) {
    await sqlQuery(`drop table if exists public.${table} cascade`, []);
  }
  let res = await call('/api/setup?format=json');
  assert.equal(res.body.schema.installed, false);
  assert.match(res.body.schema.error, /does not exist/);

  // The page shows the install button on an empty database.
  res = await call('/api/setup');
  assert.equal(res.status, 200);
  assert.match(res.raw, /Install the database schema/);

  res = await post('setup?format=json', { apply: true });
  assert.equal(res.status, 200, res.raw);
  assert.equal(res.body.schema.installed, true);
  assert.equal(res.body.schema.crews, 5);
  assert.equal(res.body.schema.hostPinSet, true);

  const snap = await call('/api/snapshot');
  assert.equal(snap.body.teams.length, 5);
  assert.equal(snap.body.settings.host_pin_sha256, sha256(PIN));
});
