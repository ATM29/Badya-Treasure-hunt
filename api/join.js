// POST /api/join — roster page actions. The host PIN is still verified in the
// browser against settings.host_pin_sha256, exactly like the original client,
// so these routes mirror the original permissive "trusted group" model.
import { sql, ok, fail, methodNotAllowed, readBody, dbConfigured, getSetting, verifyPinHash } from '../lib/backend.js';

const MAX = 10;
// Roster changes other than a player's own join/leave are host actions.
const HOST_ONLY = new Set(['move', 'remove', 'startHunt', 'toggleLock']);

async function startOf(value) {
  const date = value ? new Date(value) : new Date();
  return Number.isNaN(date.getTime()) ? new Date().toISOString() : date.toISOString();
}

export default async function handler(req, res) {
  if (req.method !== 'POST') return methodNotAllowed(res);
  if (!dbConfigured()) return fail(res, 503, 'The database is not configured yet. In Vercel, open Storage → connect a Neon database, then redeploy.');
  let body;
  try {
    body = await readBody(req);
  } catch (error) {
    return fail(res, 400, error.message);
  }
  const action = String(body.action || '');
  if (HOST_ONLY.has(action)) {
    const stored = await getSetting('host_pin_sha256');
    if (!verifyPinHash(body.pinHash, stored)) return fail(res, 403, 'Host PIN required. Unlock the host panel first.');
  }
  try {
    switch (action) {
      case 'join': {
        const name = String(body.name || '').trim().replace(/\s+/g, ' ');
        const team = String(body.teamId || '');
        if (name.length < 2) return fail(res, 400, 'Please enter your name (2+ characters).');
        if (!team) return fail(res, 400, 'Pick a crew first!');
        const locked = await sql`select value from public.settings where key='roster_locked'`;
        if (locked[0]?.value === 'true') return fail(res, 409, 'The roster is locked — talk to the host at the briefing.');
        const teams = await sql`select id,name from public.teams`;
        if (!teams.some(row => row.id === team)) return fail(res, 400, 'That crew does not exist.');
        const existing = await sql`select id,team_id from public.players where lower(name)=lower(${name}) limit 1`;
        const counts = await sql`select count(*)::int as n from public.players where team_id=${team}`;
        if ((!existing.length || existing[0].team_id !== team) && counts[0].n >= MAX) {
          return fail(res, 409, 'That crew just filled up — pick another one.');
        }
        if (existing.length) {
          await sql`update public.players set team_id=${team} where id=${existing[0].id}`;
          return ok(res, { message: existing[0].team_id === team ? 'already' : 'moved', teamId: team });
        }
        await sql`insert into public.players(name,team_id) values(${name},${team})`;
        return ok(res, { message: 'joined', teamId: team });
      }
      case 'leave': {
        const name = String(body.name || '').trim();
        if (!name) return fail(res, 400, 'Type your name first, then tap Leave.');
        const locked = await sql`select value from public.settings where key='roster_locked'`;
        if (locked[0]?.value === 'true') return fail(res, 409, 'Roster is locked — the host can remove you at the briefing.');
        const existing = await sql`select id,name from public.players where lower(name)=lower(${name}) limit 1`;
        if (!existing.length) return fail(res, 404, 'No player with that name on the roster.');
        await sql`delete from public.players where id=${existing[0].id}`;
        return ok(res, { message: 'left', name: existing[0].name });
      }
      case 'move': {
        const id = String(body.playerId || '');
        const team = String(body.teamId || '');
        if (!id || !team) return fail(res, 400, 'Missing player or crew.');
        await sql`update public.players set team_id=${team} where id=${id}`;
        return ok(res);
      }
      case 'remove': {
        const id = String(body.playerId || '');
        if (!id) return fail(res, 400, 'Missing player.');
        await sql`delete from public.players where id=${id}`;
        return ok(res);
      }
      case 'toggleLock': {
        const current = await sql`select value from public.settings where key='roster_locked'`;
        const requested = typeof body.locked === 'boolean' ? body.locked : null;
        const next = requested === null ? (current[0]?.value === 'true' ? 'false' : 'true') : String(requested);
        await sql`insert into public.settings(key,value) values('roster_locked',${next})
                  on conflict (key) do update set value=excluded.value`;
        return ok(res, { locked: next === 'true' });
      }
      case 'startHunt': {
        const value = await startOf(body.startedAt);
        await sql`insert into public.settings(key,value) values('hunt_started_at',${value})
                  on conflict (key) do update set value=excluded.value`;
        return ok(res, { startedAt: value });
      }
      default:
        return fail(res, 400, 'Unknown roster action');
    }
  } catch (error) {
    const status = error.status || (error.code === 'P0001' || error.code === '23505' ? 409 : 500);
    return fail(res, status, error.message || 'Roster action failed');
  }
}
