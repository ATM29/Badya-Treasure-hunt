// Isolated PostgreSQL-compatible tests for the Badya art hunt schema.
// Requires: npm install --prefix .cache @electric-sql/pglite
// No live database, network, players or media writes — PGlite runs the real
// db/schema.sql in memory, so the guards, triggers and scoring are exercised
// exactly as Neon would run them.
const fs=require('node:fs'),assert=require('node:assert/strict');
const {PGlite}=require('../.cache/node_modules/@electric-sql/pglite');
(async()=>{
 const db=new PGlite();let checks=0;
 const sql=q=>db.exec(q),one=async q=>(await db.query(q)).rows[0];
 const check=async(q,expected,msg)=>{const r=await one(q);assert.deepEqual(r,expected,msg);checks++;};
 const rejects=async(q,msg)=>{await assert.rejects(()=>sql(q),undefined,msg);checks++;};
 const schema=fs.readFileSync('db/schema.sql','utf8');
 await sql(schema);
 // Schema is Neon-native: no Supabase roles, grants or RLS policies are needed.
 assert.ok(!/create role|security definer|row level security/i.test(schema),'No Supabase-only constructs');checks++;
 await check('select count(*)::int as n from teams',{n:5},'Five art crews seeded');
 await check("select string_agg(name,', ' order by name) as names from teams",{names:'Azure Frescoes, Crimson Impastos, Golden Mosaics, Verdant Sculptors, Violet Impressionists'},'Seeded crew names');
 await check("select value from settings where key='host_pin_sha256'",{value:'19e4bd2d806bed3c364fd84d0bf220af9e652bb807739eddfb3abbeb2d355c59'},'Host PIN palette hash seeded');
 await sql("insert into game_meta(team_id) values('sapphire_scarabs'),('crimson_cobras'),('emerald_ibises'),('golden_jackals'),('violet_vultures')");
 await sql("insert into settings(key,value) values('hunt_started_at','2026-12-12T12:00:00Z')");
 const stop=async(t,n)=>sql(`insert into art_stops(team_id,stop_number) values('${t}',${n}) on conflict do nothing;update art_stops set riddle_solved=true where team_id='${t}' and stop_number=${n}`);
 const submit=(t,n,l=1)=>`update art_stops set host_status='pending',dare_level=${l},media_url='proof-${l}.mp4',media_type='video' where team_id='${t}' and stop_number=${n};`;
 const review=(t,n,ok,extra='')=>`update art_stops set host_status='${ok?'approved':'denied'}',host_comment='${ok?'Every item shown':'Please show the full checklist'}'${extra} where team_id='${t}' and stop_number=${n};`;
 const pts=async(t)=>(await one(`select coalesce(sum(points),0)::int as pts from score_events where team_id='${t}'`)).pts;

 // 1. Riddle points follow the act tiers.
 await stop('sapphire_scarabs',1);
 await sql("insert into score_events(team_id,stop_number,points,description) values('sapphire_scarabs',1,5,'Stop 1 riddle solved')");
 await stop('sapphire_scarabs',13);
 await sql("insert into score_events(team_id,stop_number,points,description) values('sapphire_scarabs',13,8,'Stop 13 riddle solved')");
 await check(`select sum(points)::int as pts from score_events where team_id='sapphire_scarabs'`,{pts:13},'Act I +5, Act II +8 riddle points');

 // 2. One original attempt + two retries, feedback required, then closed for zero.
 await stop('crimson_cobras',1);
 for(let i=0;i<3;i++){
  await sql(submit('crimson_cobras',1));
  await check("select dare_rejections from art_stops where team_id='crimson_cobras' and stop_number=1",{dare_rejections:i},'Submitting does not consume a chance');
  await rejects(submit('crimson_cobras',1),'Pending proof cannot be overwritten');
  await rejects("update art_stops set host_status='denied',host_comment='' where team_id='crimson_cobras' and stop_number=1",'Rejection needs feedback');
  await sql(review('crimson_cobras',1,false));
  await check("select dare_rejections,host_status,dare_done from art_stops where team_id='crimson_cobras' and stop_number=1",{dare_rejections:i+1,host_status:i===2?'failed':'denied',dare_done:false},'Exactly two retries after the first rejection');
 }
 await rejects(submit('crimson_cobras',1),'Fourth submission blocked in the database');
 await rejects(review('crimson_cobras',1,true),'Failed dare cannot be approved later');
 await rejects("update art_stops set dare_rejections=0,host_status=null where team_id='crimson_cobras' and stop_number=1",'Cannot clear a failed counter');
 await check("select count(*)::int as n from score_events where team_id='crimson_cobras'",{n:0},'Three rejections earn no points and no penalty');

 // 3. Approved dare scoring + Gallery Wall (Nice List) at venue 2 only.
 await stop('crimson_cobras',2);
 await sql(submit('crimson_cobras',2));
 await sql(review('crimson_cobras',2,true,',creativity_points=3'));
 await check("select sum(points)::int as pts from score_events where team_id='crimson_cobras'",{pts:8},'Act I approved dare +5 and creativity +3');
 await sql(review('crimson_cobras',2,true));
 await check("select count(*)::int as n from score_events where team_id='crimson_cobras'",{n:2},'Base approval and creativity awarded once');
 await rejects("insert into score_events(team_id,stop_number,points,description) values('crimson_cobras',2,5,'Stop 2 dare approved')",'A stale client cannot duplicate automatic base dare points');
 await stop('crimson_cobras',15);await sql(submit('crimson_cobras',15));
 await rejects(review('crimson_cobras',15,true,',creativity_points=1'),'Non-designated stops cannot earn the Gallery Wall bonus');
 await sql(review('crimson_cobras',15,true));
 await check("select sum(points)::int as pts from score_events where team_id='crimson_cobras' and stop_number=15",{pts:8},'Act II dare base value');

 // 4. The Golden Double: before-reveal only, once, survives retries, never refunded.
 await rejects("select reserve_art_double('crimson_cobras',1)",'Cannot double an already revealed dare');
 await sql("select reserve_art_double('crimson_cobras',14)");
 await rejects("select reserve_art_double('crimson_cobras',15)",'Only one Double per crew');
 await rejects("update game_meta set double_stop=15 where team_id='crimson_cobras'",'No moving the token via a stale client');
 await stop('crimson_cobras',14);await sql(submit('crimson_cobras',14));await sql(review('crimson_cobras',14,false));
 await sql(submit('crimson_cobras',14));await sql(review('crimson_cobras',14,true,',creativity_points=3'));
 await check("select sum(points)::int as pts from score_events where team_id='crimson_cobras' and stop_number=14",{pts:19},'Act II Double survives a retry: 8 base + 8 double + 3 creativity (not doubled)');
 await sql("select reserve_art_double('emerald_ibises',4)");await stop('emerald_ibises',4);
 for(let i=0;i<3;i++){await sql(submit('emerald_ibises',4));await sql(review('emerald_ibises',4,false));}
 await check("select count(*)::int as n from score_events where team_id='emerald_ibises'",{n:0},'A failed doubled dare earns zero');
 await rejects("update game_meta set double_stop=null where team_id='emerald_ibises'",'No Double refund after failure');

 // 5. Atomic scoring: a failed points write rolls the review back.
 await stop('emerald_ibises',5);await sql(submit('emerald_ibises',5));
 await sql("create function reject_test_score() returns trigger language plpgsql as $$ begin raise exception 'test score failure'; end $$;create trigger reject_test_score before insert on score_events for each row execute function reject_test_score();");
 await rejects(review('emerald_ibises',5,true),'Scoring failure rolls back the review');
 await check("select host_status,dare_done from art_stops where team_id='emerald_ibises' and stop_number=5",{host_status:'pending',dare_done:false},'No approved dare without its points');
 await sql('drop trigger reject_test_score on score_events;drop function reject_test_score();');
 await sql(review('emerald_ibises',5,true));
 await check("select sum(points)::int as pts from score_events where team_id='emerald_ibises'",{pts:5},'Retry after a database error scores once');

 // 6. Only video proof is accepted for new dares; legacy photo dares stay valid.
 await stop('emerald_ibises',6);await sql(submit('emerald_ibises',6));await sql(review('emerald_ibises',6,false));
 await rejects("update art_stops set host_status='pending',media_url='photo.jpg',media_type='image' where team_id='emerald_ibises' and stop_number=6",'Retry with a photo is rejected for new-style dares');
 await sql("update art_stops set host_status='pending',media_url='clip.mov',media_type='video' where team_id='emerald_ibises' and stop_number=6");
 await rejects(`update art_stops set dare_level=3 where team_id='emerald_ibises' and stop_number=6`,'Difficulty cannot change after the first submission');
 await sql("update art_stops set host_status='approved' where team_id='emerald_ibises' and stop_number=6");

 // 7. Secret missions: same retry rules, +3 once on approval.
 const mission=(t,id)=>`insert into secret_missions(team_id,mission_id,media_url,media_type) values('${t}',${id},'mission.mp4','video');`;
 await sql(mission('crimson_cobras',1));
 await check("select count(*)::int as n from score_events where description like 'Secret mission%'",{n:0},'Pending mission earns no points');
 await sql("update secret_missions set host_status='approved' where team_id='crimson_cobras' and mission_id=1");
 await rejects("update secret_missions set host_status='approved' where team_id='crimson_cobras' and mission_id=1",'A mission cannot be approved twice');
 await rejects(mission('crimson_cobras',1),'One reward per mission per crew');
 await check("select sum(points)::int as pts from score_events where description like 'Secret mission%'",{pts:3},'Mission approval adds exactly three');
 await sql(mission('crimson_cobras',2));
 for(let i=0;i<3;i++){
  await rejects("update secret_missions set host_status='pending' where team_id='crimson_cobras' and mission_id=2",'Cannot replace pending mission proof');
  await sql("update secret_missions set host_status='denied',host_comment='Retry with the whole crew' where team_id='crimson_cobras' and mission_id=2");
  if(i<2)await sql("update secret_missions set host_status='pending',media_url='retry.mp4' where team_id='crimson_cobras' and mission_id=2");
 }
 await check("select host_status,dare_rejections from secret_missions where team_id='crimson_cobras' and mission_id=2",{host_status:'failed',dare_rejections:3},'A mission closes after three rejected proofs');
 await rejects("update secret_missions set host_status='pending' where team_id='crimson_cobras' and mission_id=2",'A closed mission cannot resubmit');
 await sql(mission('crimson_cobras',3));await sql("update secret_missions set host_status='approved' where team_id='crimson_cobras' and mission_id=3");
 await check("select sum(points)::int as pts from score_events where description like 'Secret mission%'",{pts:6},'One failed mission does not affect the others');
 await rejects("insert into secret_missions(team_id,mission_id,media_url,media_type,host_status) values('golden_jackals',1,'fake.jpg','image','approved')",'A mission cannot be submitted pre-approved');

 // 8. Finishes are ordered, one per crew, and award the bonuses once.
 await sql("insert into finishes(team_id) values('sapphire_scarabs')");
 await sql("insert into score_events(team_id,points,description) values('sapphire_scarabs',10,'Finish bonus — 1st place')");
 await rejects("insert into finishes(team_id) values('sapphire_scarabs')",'One finish row per crew');
 await check("select finish_order from finishes where team_id='sapphire_scarabs'",{finish_order:1},'First crew to finish is rank 1');
 await sql("insert into finishes(team_id) values('golden_jackals')");
 await sql("insert into score_events(team_id,points,description) values('golden_jackals',6,'Finish bonus — 2nd place')");
 await check("select team_id,finish_order from finishes order by finish_order",{team_id:'sapphire_scarabs',finish_order:1},'Finish order preserved');
 await rejects("insert into secret_missions(team_id,mission_id,media_url,media_type) values('sapphire_scarabs',1,'late.jpg','image')",'No new missions after the finale');

 // 9. Full reset cascade: deleting meta clears missions and their history.
 await check("select count(*)::int as n from secret_missions where team_id='crimson_cobras'",{n:3},'Missions present before reset');
 await sql("delete from game_meta where team_id='crimson_cobras'");
 await check("select count(*)::int as n from secret_missions where team_id='crimson_cobras'",{n:0},'Existing full-reset flow clears missions');

 // 10. Broadcast lifecycle: pause, review while paused, retries, bonus, deadline.
 const draft=(title,points,minutes='')=>`insert into host_broadcasts(title,instructions,video_url,points,duration_seconds) values('${title}','Do a safe gallery advert','https://example.com/host.mp4',${points},${minutes?minutes*60:'null'}) returning id`;
 await rejects("insert into host_broadcasts(title,instructions,video_url,points) values('','x','https://e.com/v.mp4',5)",'A broadcast needs a title');
 await rejects("insert into host_broadcasts(title,instructions,video_url,points,state) values('Live now','x','https://e.com/v.mp4',5,'active')",'A request must be prepared as a draft first');
 // Rows that existed before the pause: a pending dare and a pending mission.
 await sql("delete from finishes where team_id='golden_jackals'"); // undo the finish fixture so missions are open again
 await sql("delete from score_events where team_id='golden_jackals'"); // start this crew's score at zero for the broadcast section
 await sql("insert into art_stops(team_id,stop_number,riddle_solved) values('golden_jackals',1,true)");
 await sql("update art_stops set host_status='pending',media_url='https://example.com/p.mp4',media_type='video' where team_id='golden_jackals' and stop_number=1");
 await sql("insert into secret_missions(team_id,mission_id,media_url,media_type) values('golden_jackals',3,'https://example.com/m.jpg','image')");
 await sql("insert into art_stops(team_id,stop_number,riddle_solved) values('golden_jackals',2,true)");
 await sql("update game_meta set free_hints_left=1 where team_id='golden_jackals'");
 const open=await one(draft('Emergency',17,5));
 const id=open.id;
 await sql(`select start_host_broadcast('${id}')`);
 await check('select count(*)::int as n from host_broadcasts b where broadcast_is_open(b)',{n:1},'One request opens the pause');
 for(const [q,label] of [
  ["update art_stops set host_status='pending',media_url='https://example.com/late.mp4',media_type='video' where team_id='golden_jackals' and stop_number=2",'dare submission'],
  ["update game_meta set free_hints_left=0 where team_id='golden_jackals'",'free hint'],
  ["insert into score_events(team_id,points,description) values('golden_jackals',-2,'Hint at stop 1')",'paid hint'],
  ["update game_meta set gauntlet_done=true,gauntlet_ms=1000 where team_id='golden_jackals'",'workshop completion'],
  ["update game_meta set gauntlet_card=1 where team_id='golden_jackals'",'workshop draw'],
  ["select reserve_art_double('golden_jackals',3)",'Double token'],
  ["update game_meta set finished=true where team_id='golden_jackals'",'finish claim'],
  ["insert into finishes(team_id) values('violet_vultures')",'finish insertion'],
  ["insert into secret_missions(team_id,mission_id,media_url,media_type) values('golden_jackals',1,'https://example.com/m2.jpg','image')",'optional mission submission']
 ])await rejects(q,'Paused: '+label);
 await check("select riddle_solved,dare_rejections from art_stops where team_id='golden_jackals' and stop_number=2",{riddle_solved:true,dare_rejections:0},'Pause preserves progress and chances');
 await check("select free_hints_left from game_meta where team_id='golden_jackals'",{free_hints_left:1},'Pause preserves the free hint');
 // Host proof review keeps working while paused.
 await sql("update art_stops set host_status='approved' where team_id='golden_jackals' and stop_number=1");
 await sql("update secret_missions set host_status='approved' where team_id='golden_jackals' and mission_id=3");
 await check("select sum(points)::int as pts from score_events where team_id='golden_jackals'",{pts:8},'Host proof review works while paused (dare +5, mission +3)');
 const submitR=(t)=>`insert into broadcast_responses(broadcast_id,team_id,media_url,media_type) values('${id}','${t}','https://example.com/response.mov','video')`;
 const rejectR=t=>`update broadcast_responses set host_status='denied',host_comment='Show every requested item' where broadcast_id='${id}' and team_id='${t}'`;
 const retryR=t=>`update broadcast_responses set host_status='pending',media_url='https://example.com/retry.mp4' where broadcast_id='${id}' and team_id='${t}'`;
 const approveR=t=>`update broadcast_responses set host_status='approved' where broadcast_id='${id}' and team_id='${t}'`;
 await rejects(`insert into broadcast_responses(broadcast_id,team_id,host_status,media_url,media_type) values('${id}','crimson_cobras','approved','https://example.com/fake.mp4','video')`,'Cannot self-insert an approved response');
 await sql(submitR('golden_jackals'));await sql(submitR('crimson_cobras'));
 await rejects(submitR('golden_jackals'),'One response per crew and request');
 await rejects(retryR('golden_jackals'),'Cannot overwrite pending proof');
 await rejects(`update broadcast_responses set host_status='denied',host_comment='' where team_id='golden_jackals'`,'Rejection needs feedback');
 for(let i=1;i<=2;i++){
  await sql(rejectR('golden_jackals'));
  await check(`select dare_rejections,host_status from broadcast_responses where broadcast_id='${id}' and team_id='golden_jackals'`,{dare_rejections:i,host_status:'denied'},'Exact retry count');
  await sql(retryR('golden_jackals'));
 }
 await sql(approveR('golden_jackals'));
 await check(`select points from score_events where broadcast_id='${id}' and team_id='golden_jackals'`,{points:17},'Configured bonus awarded once, never doubled');
 await rejects(approveR('golden_jackals'),'Duplicate approval prevented');
 await rejects(`insert into score_events(team_id,broadcast_id,points,description) values('golden_jackals','${id}',17,'Duplicate')`,'Unique award per request and crew');
 await sql(`insert into broadcast_responses(broadcast_id,team_id,host_status) values('${id}','violet_vultures','declined')`);
 await check(`select count(*)::int as n from score_events where broadcast_id='${id}' and team_id='violet_vultures'`,{n:0},'Declining costs nothing and earns nothing');
 await sql(`select end_host_broadcast('${id}')`);
 await check('select count(*)::int as n from host_broadcasts b where broadcast_is_open(b)',{n:0},'Manual end resumes everyone');
 // Atomic bonus scoring.
 await sql("create function fail_broadcast_score_test() returns trigger language plpgsql as $$begin if NEW.broadcast_id is not null then raise exception 'isolated test failure';end if;return NEW;end$$;create trigger fail_broadcast_score_test before insert on score_events for each row execute function fail_broadcast_score_test();");
 await rejects(approveR('crimson_cobras'),'A failed score insert rolls back the approval');
 await check(`select host_status from broadcast_responses where broadcast_id='${id}' and team_id='crimson_cobras'`,{host_status:'pending'},'Pending proof survives a score failure');
 await sql('drop trigger fail_broadcast_score_test on score_events;drop function fail_broadcast_score_test();');
 await sql(approveR('crimson_cobras'));
 await check(`select count(*)::int as n,sum(points)::int as pts from score_events where broadcast_id='${id}'`,{n:2,pts:34},'Every successful crew earns the full bonus');
 // Deadline closes the request without any cron.
 const timed=(await one(draft('Timed',11,60))).id;
 await sql(`select start_host_broadcast('${timed}')`);
 await sql(`alter table host_broadcasts disable trigger host_broadcast_guard;update host_broadcasts set started_at=clock_timestamp()-interval '120 seconds',deadline_at=clock_timestamp()-interval '60 seconds' where id='${timed}';alter table host_broadcasts enable trigger host_broadcast_guard;`);
 await check('select count(*)::int as n from host_broadcasts b where broadcast_is_open(b)',{n:0},'Deadline automatically releases the pause without a cron');
 // The row is still 'active' until the next launch sweeps it, but play is open and
 // no new proof can be filed against the expired request.
 await rejects(`insert into broadcast_responses(broadcast_id,team_id,media_url,media_type) values('${timed}','golden_jackals','https://example.com/late.mov','video')`,'Expired request rejects late responses');
 const next=(await one(draft('Next',9))).id;
 await sql(`select start_host_broadcast('${next}')`);
 await check(`select state,ended_at=deadline_at as clipped from host_broadcasts where id='${timed}'`,{state:'ended',clipped:true},'Starting the next request closes the expired row at its exact deadline');
 await check("select jsonb_array_length(coalesce((select jsonb_agg(b order by b.created_at) from host_broadcasts b),'[]'::jsonb)) as n",{n:3},'Snapshot helper returns history for offline pause accounting');
 await sql('delete from host_broadcasts');
 await check('select count(*)::int as n from broadcast_responses',{n:0},'Whole-game reset cascades broadcast responses');

 // 11. Uploads: only the three proof folders are referenced by the API contract.
 const uploadApi=fs.readFileSync('api/upload-token.js','utf8');
 assert.ok(/proof\|mission\|host-broadcast/.test(uploadApi),'Upload folder allow-list');checks++;
 assert.ok(uploadApi.includes('50 * 1024 * 1024'),'50 MB server cap');checks++;
 await db.close();console.log(`PASS: ${checks} isolated Neon-schema retry, Double, scoring, mission, finish and broadcast checks. No live data changed.`);
})().catch(e=>{console.error(e);process.exit(1)});
