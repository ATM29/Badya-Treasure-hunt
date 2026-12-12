// POST /api/game — every player and host mutation for the phone game.
// Mirrors the original client's direct table writes, but through Vercel
// Functions so the database URL never reaches a browser. The database
// triggers remain authoritative for scoring, retries and the Double token.
import { sql, ok, fail, methodNotAllowed, readBody, dbConfigured, getSetting, verifyPinHash } from '../lib/backend.js';

const METHODS_OK = new Set(['ensureMeta', 'solveRiddle', 'recordWrong', 'hint', 'reserveDouble',
  'submitDare', 'reviewDare', 'startHunt', 'quickAward', 'resetAll', 'drawCard', 'completeWorkshop',
  'submitMission', 'reviewMission', 'claimFinish', 'saveBroadcast', 'launchBroadcast', 'endBroadcast',
  'submitBroadcast', 'declineBroadcast', 'reviewBroadcast', 'clearScores']);

const ALLOWED_MEDIA = new Set(['image', 'video']);
// Local development serves proofs from /dev-media/ (scripts/blob-stub.mjs), so the
// https-only rule relaxes to "an uploaded URL" there. Production is unchanged.
const LOCAL = /^\/dev-media\//;
const MEDIA_URL = /^https:\/\//;
const proofUrl = url => MEDIA_URL.test(url) || (Boolean(process.env.DATABASE_URL?.startsWith('postgres://local')) && LOCAL.test(url));
const startOf = value => new Date(value).toISOString();

// Actions that change the whole game, not one crew's own progress. They must
// carry the host PIN hash (the same hex the pages already compute locally).
const HOST_ONLY = new Set(['reviewDare', 'quickAward', 'resetAll', 'clearScores', 'startHunt',
  'reviewMission', 'launchBroadcast', 'endBroadcast', 'reviewBroadcast']);
async function hostPinOk(body) {
  const stored = await getSetting('host_pin_sha256');
  return verifyPinHash(body.pinHash, stored);
}

function badRequest(res, message) { return fail(res, 400, message); }

async function reviewStop({ teamId, stopNumber, ok: accept, comment, creativity }) {
  const points = Math.max(0, Math.min(3, Number(creativity) || 0));
  const result = await sql`
    update public.art_stops
       set host_status=${accept ? 'approved' : 'denied'},
           host_comment=${accept ? (comment || null) : comment.trim()},
           creativity_points=${accept ? points : 0}
     where team_id=${teamId} and stop_number=${stopNumber} and host_status='pending'
    returning *`;
  return result[0] || null;
}

export default async function handler(req, res) {
  if (req.method !== 'POST') return methodNotAllowed(res);
  if (!dbConfigured()) return fail(res, 503, 'The database is not configured yet. In Vercel, open Storage → connect a Neon database, then redeploy.');
  let body;
  try { body = await readBody(req); } catch (error) { return badRequest(res, error.message); }
  const action = String(body.action || '');
  if (!METHODS_OK.has(action)) return badRequest(res, 'Unknown action');
  if (HOST_ONLY.has(action) && !(await hostPinOk(body))) {
    return fail(res, 403, 'Host PIN required. Unlock the host panel first.');
  }

  try {
    switch (action) {
      case 'ensureMeta': {
        const teamId = String(body.teamId || '');
        if (!teamId) return badRequest(res, 'Missing crew.');
        const free = teamId === 'emerald_ibises' ? 2 : 1;
        await sql`insert into public.game_meta(team_id,free_hints_left) values(${teamId},${free})
                  on conflict (team_id) do nothing`;
        return ok(res);
      }
      case 'solveRiddle': {
        const teamId = String(body.teamId || '');
        const stopNumber = Number(body.stopNumber);
        const lat = Number.isFinite(body.lat) ? body.lat : null;
        const lng = Number.isFinite(body.lng) ? body.lng : null;
        if (!teamId || !(stopNumber >= 1 && stopNumber <= 18)) return badRequest(res, 'Missing crew or stop.');
        await sql`insert into public.art_stops(team_id,stop_number) values(${teamId},${stopNumber})
                  on conflict (team_id,stop_number) do nothing`;
        const solved = await sql`
          update public.art_stops
             set riddle_solved=true, solved_at=now(), lat=${lat}, lng=${lng}
           where team_id=${teamId} and stop_number=${stopNumber} and riddle_solved=false
          returning *`;
        if (!solved.length) return ok(res, { already: true });
        const tier = stopNumber <= 12 ? 1 : 2;
        const points = tier === 1 ? 5 : 8;
        await sql`insert into public.score_events(team_id,stop_number,points,description)
                  values(${teamId},${stopNumber},${points},${'Stop ' + stopNumber + ' riddle solved'})`;
        return ok(res, { solved: true, points });
      }
      case 'recordWrong': {
        const teamId = String(body.teamId || '');
        const stopNumber = Number(body.stopNumber);
        if (!teamId || !(stopNumber >= 1 && stopNumber <= 18)) return badRequest(res, 'Missing crew or stop.');
        const existing = await sql`select attempts from public.art_stops where team_id=${teamId} and stop_number=${stopNumber}`;
        if (!existing.length) {
          await sql`insert into public.art_stops(team_id,stop_number,attempts) values(${teamId},${stopNumber},1)`;
        } else {
          await sql`update public.art_stops set attempts=${(existing[0].attempts || 0) + 1}
                     where team_id=${teamId} and stop_number=${stopNumber}`;
        }
        return ok(res);
      }
      case 'hint': {
        const teamId = String(body.teamId || '');
        const stopNumber = Number(body.stopNumber);
        const meta = await sql`select free_hints_left from public.game_meta where team_id=${teamId}`;
        if (!meta.length) return badRequest(res, 'Choose your crew first.');
        if ((meta[0].free_hints_left || 0) > 0) {
          await sql`update public.game_meta set free_hints_left=free_hints_left-1, updated_at=now() where team_id=${teamId}`;
          return ok(res, { free: true });
        }
        await sql`insert into public.score_events(team_id,stop_number,points,description)
                  values(${teamId},${stopNumber},-2,${'Hint at stop ' + stopNumber})`;
        return ok(res, { free: false });
      }
      case 'reserveDouble': {
        await sql`select public.reserve_art_double(${String(body.teamId || '')}, ${Number(body.stopNumber)})`;
        return ok(res);
      }
      case 'submitDare': {
        const teamId = String(body.teamId || '');
        const stopNumber = Number(body.stopNumber);
        const level = Number(body.dareLevel);
        const mediaUrl = String(body.mediaUrl || '');
        const mediaType = String(body.mediaType || '');
        const rejections = Number(body.dareRejections) || 0;
        if (!teamId || !(stopNumber >= 1 && stopNumber <= 18)) return badRequest(res, 'Missing crew or stop.');
        if (!(level >= 1 && level <= 3)) return badRequest(res, 'Choose your dare difficulty first.');
        if (!ALLOWED_MEDIA.has(mediaType)) return badRequest(res, 'Capture a photo or video first.');
        if (!proofUrl(mediaUrl)) return badRequest(res, 'Proof must be an uploaded https URL.');
        const result = await sql`
          update public.art_stops
             set host_status='pending', dare_level=${level}, media_url=${mediaUrl}, media_type=${mediaType},
                 submitted_at=now()
           where team_id=${teamId} and stop_number=${stopNumber} and dare_done=false
             and riddle_solved=true and dare_rejections=${rejections}
          returning *`;
        if (!result.length) return fail(res, 409, 'State changed — refresh and try again.');
        return ok(res);
      }
      case 'reviewDare': {
        const accept = Boolean(body.ok);
        const comment = String(body.comment || '').trim();
        if (!accept && !comment) return badRequest(res, 'Add a comment so the team knows what to fix.');
        const updated = await reviewStop({
          teamId: String(body.teamId || ''),
          stopNumber: Number(body.stopNumber),
          ok: accept,
          comment,
          creativity: body.creativity,
        });
        if (!updated) return fail(res, 409, 'Already reviewed or replaced. Loading the latest proof.');
        return ok(res, { status: updated.host_status, rejections: updated.dare_rejections });
      }
      case 'startHunt': {
        await sql`insert into public.settings(key,value) values('hunt_started_at',${startOf(body.startedAt || new Date())})
                  on conflict (key) do update set value=excluded.value`;
        return ok(res);
      }
      case 'quickAward': {
        const points = parseInt(body.points, 10);
        if (!Number.isFinite(points) || points === 0) return badRequest(res, 'Enter points (e.g. 3 or -2)');
        const description = String(body.description || '').trim() || 'Host award';
        await sql`insert into public.score_events(team_id,stop_number,points,description)
                  values(${String(body.teamId || '')},null,${points},${description})`;
        return ok(res);
      }
      case 'clearScores': {
        // Scoreboard convenience: wipe points only, keep every dare in progress.
        if (body.confirm !== 'RESET') return badRequest(res, 'Type RESET to clear the score events.');
        await sql`delete from public.score_events where id is not null`;
        return ok(res);
      }
      case 'resetAll': {
        if (body.confirm !== 'RESET') return badRequest(res, 'Type RESET to wipe the game.');
        await sql`delete from public.host_broadcasts where title <> '__none__'`;
        await sql`delete from public.score_events where id is not null`;
        await sql`delete from public.art_stops where stop_number <> -1`;
        await sql`delete from public.finishes where finish_order <> -1`;
        await sql`delete from public.game_meta where team_id <> '__none__'`;
        await sql`insert into public.settings(key,value) values('hunt_started_at','')
                  on conflict (key) do update set value=''`;
        return ok(res);
      }
      case 'drawCard': {
        const teamId = String(body.teamId || '');
        const pick = 1 + Math.floor(Math.random() * 6);
        const result = await sql`update public.game_meta set gauntlet_card=${pick}, updated_at=now()
                                  where team_id=${teamId} and gauntlet_done=false returning *`;
        if (!result.length) return fail(res, 409, 'The workshop pass is already claimed.');
        return ok(res, { card: pick });
      }
      case 'completeWorkshop': {
        const teamId = String(body.teamId || '');
        const ms = Math.max(0, Math.round(Number(body.ms) || 0));
        const result = await sql`update public.game_meta
                                   set gauntlet_done=true, gauntlet_ms=${ms}, updated_at=now()
                                 where team_id=${teamId} and gauntlet_done=false returning *`;
        if (!result.length) return ok(res, { already: true });
        await sql`insert into public.score_events(team_id,stop_number,points,description)
                  values(${teamId},null,10,${'Curator\'s Workshop Challenge passed'})`;
        if (ms < 120000) {
          await sql`insert into public.score_events(team_id,stop_number,points,description)
                    values(${teamId},null,3,'Workshop speed bonus (<2:00)')`;
        }
        return ok(res, { ms, speed: ms < 120000 });
      }
      case 'submitMission': {
        const teamId = String(body.teamId || '');
        const missionId = Number(body.missionId);
        const mediaUrl = String(body.mediaUrl || '');
        const mediaType = String(body.mediaType || '');
        const rejections = Number(body.dareRejections) || 0;
        if (!(missionId >= 1 && missionId <= 3)) return badRequest(res, 'Unknown mission.');
        if (!ALLOWED_MEDIA.has(mediaType) || !proofUrl(mediaUrl)) return badRequest(res, 'Choose proof for an open mission first.');
        const existing = await sql`select host_status from public.secret_missions where team_id=${teamId} and mission_id=${missionId}`;
        if (existing.length && existing[0].host_status === 'denied') {
          const result = await sql`update public.secret_missions
                                      set host_status='pending', media_url=${mediaUrl}, media_type=${mediaType}
                                    where team_id=${teamId} and mission_id=${missionId} and host_status='denied'
                                      and dare_rejections=${rejections} returning *`;
          if (!result.length) return fail(res, 409, 'Mission changed on another phone. Refresh.');
        } else if (!existing.length) {
          await sql`insert into public.secret_missions(team_id,mission_id,host_status,media_url,media_type)
                    values(${teamId},${missionId},'pending',${mediaUrl},${mediaType})`;
        } else {
          return fail(res, 409, 'Choose proof for an open mission first.');
        }
        return ok(res);
      }
      case 'reviewMission': {
        const accept = Boolean(body.ok);
        const comment = String(body.comment || '').trim();
        if (!accept && !comment) return badRequest(res, 'Add feedback before rejecting.');
        const result = await sql`update public.secret_missions
                                    set host_status=${accept ? 'approved' : 'denied'},
                                        host_comment=${accept ? (comment || null) : comment}
                                  where team_id=${String(body.teamId || '')} and mission_id=${Number(body.missionId)}
                                    and host_status='pending' returning *`;
        if (!result.length) return fail(res, 409, 'Already reviewed or replaced. Refreshing.');
        return ok(res);
      }
      case 'claimFinish': {
        const teamId = String(body.teamId || '');
        const result = await sql`update public.game_meta set finished=true, updated_at=now()
                                  where team_id=${teamId} and finished=false returning *`;
        if (!result.length) return ok(res, { already: true });
        const inserted = await sql`insert into public.finishes(team_id) values(${teamId})
                                   on conflict (team_id) do nothing returning *`;
        if (!inserted.length) return ok(res, { already: true });
        const rank = inserted[0].finish_order;
        if (rank <= 3) {
          const pts = rank === 1 ? 10 : rank === 2 ? 6 : 3;
          await sql`insert into public.score_events(team_id,stop_number,points,description)
                    values(${teamId},null,${pts},${'Finish bonus — ' + (rank === 1 ? '1st' : rank === 2 ? '2nd' : '3rd') + ' place'})`;
        }
        return ok(res, { rank });
      }
      case 'saveBroadcast': {
        const title = String(body.title || '').trim();
        const instructions = String(body.instructions || '').trim();
        const videoUrl = String(body.videoUrl || '');
        const points = Number(body.points);
        const minutes = body.minutes === '' || body.minutes == null ? null : Number(body.minutes);
        if (!title || !instructions || !videoUrl) return badRequest(res, 'Add a title, instructions and video.');
        if (!Number.isInteger(points) || points < 1 || points > 100) return badRequest(res, 'Points must be 1–100.');
        if (minutes !== null && (!Number.isInteger(minutes) || minutes < 1 || minutes > 60)) return badRequest(res, 'Minutes must be 1–60 or blank.');
        const inserted = await sql`insert into public.host_broadcasts(title,instructions,video_url,points,duration_seconds)
                                   values(${title},${instructions},${videoUrl},${points},${minutes === null ? null : minutes * 60})
                                   returning id`;
        return ok(res, { id: inserted[0].id });
      }
      case 'launchBroadcast': {
        await sql`select public.start_host_broadcast(${String(body.id || '')})`;
        return ok(res);
      }
      case 'endBroadcast': {
        await sql`select public.end_host_broadcast(${String(body.id || '')})`;
        return ok(res);
      }
      case 'submitBroadcast': {
        const broadcastId = String(body.broadcastId || '');
        const teamId = String(body.teamId || '');
        const mediaUrl = String(body.mediaUrl || '');
        const mediaType = String(body.mediaType || '');
        const rejections = Number(body.dareRejections) || 0;
        if (!ALLOWED_MEDIA.has(mediaType) || !proofUrl(mediaUrl)) return badRequest(res, 'Upload photo or video proof.');
        const existing = await sql`select host_status from public.broadcast_responses
                                    where broadcast_id=${broadcastId} and team_id=${teamId}`;
        if (!existing.length) {
          await sql`insert into public.broadcast_responses(broadcast_id,team_id,host_status,media_url,media_type)
                    values(${broadcastId},${teamId},'pending',${mediaUrl},${mediaType})`;
        } else if (existing[0].host_status === 'denied') {
          const result = await sql`update public.broadcast_responses
                                      set host_status='pending', media_url=${mediaUrl}, media_type=${mediaType}
                                    where broadcast_id=${broadcastId} and team_id=${teamId} and host_status='denied'
                                      and dare_rejections=${rejections} returning *`;
          if (!result.length) return fail(res, 409, 'Response changed on another phone. Refresh.');
        } else {
          return fail(res, 409, 'This response is already submitted or closed.');
        }
        return ok(res);
      }
      case 'declineBroadcast': {
        const broadcastId = String(body.broadcastId || '');
        const teamId = String(body.teamId || '');
        const existing = await sql`select host_status from public.broadcast_responses
                                    where broadcast_id=${broadcastId} and team_id=${teamId}`;
        if (!existing.length) {
          await sql`insert into public.broadcast_responses(broadcast_id,team_id,host_status)
                    values(${broadcastId},${teamId},'declined')`;
        } else if (existing[0].host_status === 'denied') {
          const result = await sql`update public.broadcast_responses
                                      set host_status='declined', media_url=null, media_type=null
                                    where broadcast_id=${broadcastId} and team_id=${teamId} and host_status='denied' returning *`;
          if (!result.length) return fail(res, 409, 'Response changed on another phone. Refresh.');
        } else {
          return fail(res, 409, 'This response is already submitted or closed.');
        }
        return ok(res);
      }
      case 'reviewBroadcast': {
        const accept = Boolean(body.ok);
        const comment = String(body.comment || '').trim();
        if (!accept && !comment) return badRequest(res, 'Add feedback before rejecting.');
        const result = await sql`update public.broadcast_responses
                                    set host_status=${accept ? 'approved' : 'denied'},
                                        host_comment=${accept ? (comment || null) : comment}
                                  where broadcast_id=${String(body.broadcastId || '')} and team_id=${String(body.teamId || '')}
                                    and host_status='pending' returning *`;
        if (!result.length) return fail(res, 409, 'Already reviewed or replaced. Refreshing.');
        return ok(res);
      }
      default:
        return badRequest(res, 'Unknown action');
    }
  } catch (error) {
    // Guard triggers raise plain plpgsql exceptions (P0001) for rule violations;
    // surface those as 409 so the phones can tell "retry" from "server broken".
    const status = error.status || (error.code === 'P0001' || error.code === '23505' ? 409 : 500);
    return fail(res, status, error.message || 'Action failed');
  }
}
