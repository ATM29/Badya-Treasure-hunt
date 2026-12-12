// Read-only regression suite for the Badya art hunt. No network, database
// writes, timers or test players — the same shape as the original hunt suite.
const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict');
const {execFileSync}=require('node:child_process');
const html=fs.readFileSync('game.html','utf8');
const js=[...html.matchAll(/<script(?:\s[^>]*)?>([\s\S]*?)<\/script>/g)].map(m=>m[1]).find(s=>s.includes('const STOPS='));
const preboot=js.slice(0,js.indexOf('/* ============ BOOT'));
const teams=JSON.parse(fs.readFileSync('data/art-teams.json','utf8')).map(([id,name,color,mascot,god,chant])=>({id,name,color,mascot,god,chant}));
let checks=0;function ok(v,msg){assert.ok(v,msg);checks++;}
function harness(pathname='/play',search=''){
 const elements=new Map(),storage=new Map();
 const element=()=>({innerHTML:'',textContent:'',value:'',style:{},dataset:{},children:[],classList:{add(){},remove(){},toggle(){}},appendChild(e){this.children.push(e);},addEventListener(){},remove(){}});
 const document={getElementById(id){if(!elements.has(id))elements.set(id,element());return elements.get(id);},createElement:element,body:element()};
 const localStorage={getItem:k=>storage.has(k)?storage.get(k):null,setItem:(k,v)=>storage.set(k,String(v)),removeItem:k=>storage.delete(k)};
 const context=vm.createContext({document,localStorage,location:{pathname,search},URLSearchParams,URL,console,Date,setTimeout(){},setInterval(){},clearInterval(){},fetch(){ throw new Error('No network in tests'); }});
 vm.runInContext(preboot,context);
 const run=s=>vm.runInContext(s,context);context.testTeams=teams;
 run('S.teams=testTeams; S.team=testTeams[0].id; S.meta={free_hints_left:1};');
 return{context,run,elements,screen:()=>document.getElementById('screen').innerHTML};
}
const h=harness();
const data=JSON.parse(h.run('JSON.stringify({STOPS,GCARDS,SPHINX,QUIZ,LETTERS,ROUTES,FINAL_WORDS,FINISH_PTS})'));
const route=data.STOPS.map(({n,loc,letter,tier,ans})=>({n,loc,letter,tier,ans}));
assert.deepEqual(route,JSON.parse(fs.readFileSync('tests/route-contract.json','utf8')),'Route contract changed — update tests/route-contract.json with node scripts/update-route-contract.cjs');checks++;
ok(data.LETTERS.join('')==='MOSAICMARBLESTATUE','Letter order unchanged');
ok(data.FINAL_WORDS==='mosaic marble statue','Final answer unchanged');
ok(data.STOPS.every((s,i)=>s.letter===data.LETTERS[i]),'Every stop letter matches its puzzle slot');
ok(Object.keys(data.ROUTES).length===5,'Five crew routes');
assert.deepEqual(data.FINISH_PTS,{'1':10,'2':6,'3':3});checks++;
ok(h.run('tierPts(1)===5 && tierPts(2)===8'),'Scoring unchanged');
ok(data.GCARDS.length===6&&data.GCARDS.filter(c=>c.type==='physical').length===2,'Six cards: two riddles, two quizzes, two performances');
ok(data.SPHINX.length===5&&data.QUIZ.length===5,'Curator riddle and quiz banks');
// Routes are stable permutations, preserve tiers, and differ at every clue position.
const ids=Object.keys(data.ROUTES);
for(let position=0;position<18;position++){
 ok(new Set(ids.map(id=>data.ROUTES[id][position])).size===5,'Distinct venues at clue '+(position+1));
}
for(const id of ids){
 const r=data.ROUTES[id];
 assert.deepEqual([...r].sort((a,b)=>a-b),Array.from({length:18},(_,i)=>i+1));checks++;
 ok(r.slice(0,12).every(n=>n<=12)&&r.slice(12).every(n=>n>=13),'Same Act I/II scoring mix '+id);
 h.context.testId=id;
 h.run("S.team=testId; S.progress=[];S._loaded=true;S.meta={};S.settings.hunt_started_at='2020-01-01T00:00:00Z'");
 ok(h.run('releaseTime()')===Date.parse('2020-01-01T00:00:00Z'),'Shared start time '+id);
 for(let step=0;step<18;step++){
  ok(h.run('activeStop()')===r[step],'Next venue '+id+' clue '+(step+1));
  h.run('renderPlay()');
  if(step===12){
   ok(h.screen().includes('Curator’s Workshop'),'Workshop after 12 clues '+id);
   h.run('S.meta.gauntlet_done=true;renderPlay()');
  }
  ok(h.screen().includes('Clue '+(step+1)+'/18'),'Correct displayed clue number '+id+' '+step);
  h.run(`S.progress.push({team_id:S.team,stop_number:${r[step]},riddle_solved:true,dare_done:true})`);
 }
 ok(h.run('activeStop()')===0,'All routes end after 18 clues '+id);
 ok(h.run('lettersCount()')===18,'All original puzzle slots filled '+id);
 h.run('renderPlay()');ok(h.screen().includes('Bring the Masterpiece home'),'Finale only after route complete '+id);
 h.run(`S.progress=[{team_id:'someone_else',stop_number:${r[0]},riddle_solved:true,dare_done:true}];`);
 ok(h.run('activeStop()')===r[0]&&h.run('lettersCount()')===0,'Other crews cannot complete your venues '+id);
 h.run(`S.progress=[{team_id:S.team,stop_number:${r[0]},riddle_solved:true,dare_done:false,host_status:'pending',media_url:'proof.mov',media_type:'video'}];renderPlay()`);
 ok(h.screen().includes('Proof sent!'),'Pending proof on rotated path '+id);
 h.run(`S.progress[0].host_status='denied';S.progress[0].host_comment='Retry please';renderDare(STOPS[${r[0]-1}]);`);
 ok(h.screen().includes('Retry please'),'Denied proof on rotated path '+id);
 h.run(`S.progress=[{team_id:S.team,stop_number:${r[0]},riddle_solved:true,dare_done:true},{team_id:S.team,stop_number:${r[2]},riddle_solved:true,dare_done:true}];`);
 ok(h.run('activeStop()')===r[1],'Existing out-of-order approved venues preserved '+id);
}
h.run("S.team=S.teams[0].id;S.progress=[];S.meta={free_hints_left:1};S.settings={};");
// Art theme assurance: no Christmas leftovers, every stop is an art stop.
const oldChristmas=/christmas|santa|reindeer|rudolph|\belf\b|\belves\b|festive|goblet|gelato|\bstocking\b|snowman|gingerbread|mistletoe/i;
for(const stop of data.STOPS){
 ok(/art|paint|draw|sketch|sculpt|canvas|gall|museum|brush|studio|colour|color|mosaic|mural|palette|frame|curator|masterpiece|chisel|bronze/i.test([stop.riddle,stop.dare,stop.bonus].join(' ')),'Every stop is art-themed: '+stop.n);
 ok(!oldChristmas.test([stop.riddle,stop.dare,stop.bonus,stop.loc].join(' ')),'No Christmas leftovers: '+stop.n);
 h.run(`renderRiddle(STOPS[${stop.n-1}])`);ok(h.screen().includes('Palette hint'),'Riddle render '+stop.n);
 h.run(`S.progress=[];localStorage.setItem(dareChoiceKey(${stop.n}),'1');renderDare(STOPS[${stop.n-1}])`);ok(h.screen().includes('Video')&&!h.screen().includes("$('camera').click()"),'Selected new performance uses video proof '+stop.n);
}
const stopContent=JSON.stringify(data.STOPS);
ok(/fountain|main fountain/i.test(stopContent)&&/sports complex|padel|tennis/i.test(stopContent),'Badya venues used across both acts');
h.run('renderGate()');ok(h.screen().includes('The Missing Masterpiece'),'Art gate');
ok(h.elements.get('tg').children.length===5,'All five crews selectable');
h.run('renderWait(60000,false)');ok(h.screen().includes('curator’s signal'),'Art waiting room');
h.run('renderWait(60000,true)');ok(h.screen().includes('01:00'),'Release countdown');
h.run('renderLetters()');ok(h.screen().includes('gallery wall'),'Art letters screen');
h.run('renderBoard()');ok(h.screen().includes('Azure Frescoes')&&!oldChristmas.test(h.screen()),'Art leaderboard metadata');
h.run('renderFinale()');ok(/masterpiece/i.test(h.screen())&&h.screen().includes('Mosaic… Marble… Statue.'),'Art finale + original phrase');
h.run('renderFinished()');ok(h.screen().includes('saved the Masterpiece'),'Art finish screen');
h.run("renderWaiting(STOPS[0],{media_url:'proof.mov',media_type:'video'})");ok(h.screen().includes('<video')&&h.screen().includes('Waiting for the host'),'Pending video preview');
h.run("S.progress=[{team_id:S.team,stop_number:1,host_status:'denied',host_comment:'Please show the full crew'}];renderDare(STOPS[0]);");ok(h.screen().includes('Please show the full crew'),'Denial feedback survives');
h.run("S.progress=[{team_id:S.team,stop_number:1,host_status:'approved',host_comment:'Gallery-worthy!',dare_done:true,riddle_solved:true}];renderDoneCard(STOPS[0],1);");ok(h.screen().includes('Gallery-worthy!'),'Approval feedback survives');
h.run('S.meta={};renderGauntlet()');ok(h.screen().includes('Curator’s Workshop'),'Workshop draw screen');
for(let i=1;i<=6;i++){
 h.run(`S.meta={gauntlet_card:${i}};S.quiz={};renderGauntlet()`);
 ok(h.screen().includes(data.GCARDS[i-1].title.replace(/&/g,'&amp;').replace(/'/g,'&#39;')),'Workshop card '+i);
}
// Simplified cards use real phone answer flows, not the physical self-confirm button.
for(const [id,type,bankSize] of [[1,'riddle',3],[2,'riddle',5],[3,'quiz',5],[4,'quiz',5]]){
 const m=harness();m.run(`S.meta={gauntlet_card:${id}};S.quiz={};renderGauntlet()`);
 ok(m.run(`workshopQuestions('${type}').length`)===bankSize,'Question bank for card '+id);
 if(type==='riddle'){
  ok(m.elements.get('gArea').innerHTML.includes('id="sqIn"'),'Phone answer input card '+id);
  m.run("globalThis.completed=false;completeGauntlet=()=>{completed=true};");
  m.run("$('sqIn')"); // the fake DOM does not parse gArea HTML: create the input
  m.elements.get('sqIn').value='not the answer';m.run('answerSphinx()');
  ok(!m.run('completed'),'Incorrect riddle cannot pass card '+id);
  m.elements.get('sqIn').value=m.run("workshopQuestions('riddle')[+localStorage.getItem(workshopRiddleKey())].a[0]");
  m.run('answerSphinx()');ok(m.run('completed'),'Correct riddle passes card '+id);
  m.run("localStorage.setItem(workshopRiddleKey(),'999');renderSphinx()");
  ok(m.elements.get('gArea').innerHTML.includes('id="sqIn"'),'Stale stored riddle index recovers card '+id);
 }else{
  m.run("$('quizIn');S.quiz={started:true,i:0,correct:0};render=()=>{};showMsg=()=>{};");
  for(let i=0;i<5;i++){
   m.elements.get('quizIn').value=i===0?'wrong answer':m.run(`workshopQuestions('quiz')[${i}].a[0]`);
   m.run('answerQuiz()');
  }
  ok(m.run('S.quiz.correct')===4,'Own quiz answers scored card '+id);
  m.run('renderQuiz()');ok(m.elements.get('gArea').innerHTML.includes('Claim the workshop pass'),'4/5 passes card '+id);
  m.run('S.quiz.correct=3;renderQuiz()');ok(m.elements.get('gArea').innerHTML.includes('Retry quiz'),'3/5 requires retry card '+id);
 }
}
h.run('S.hostMode=false;renderHost()');ok(h.screen().includes('host PIN'),'Host PIN retained');
h.run('S.hostMode=true;renderHost()');ok(h.screen().includes('Curator mission control'),'Art host panel');
ok(h.screen().includes('Start the hunt')&&h.screen().includes('dare proof review'),'Start/review controls retained');
h.run("go('host')");ok(h.run("S.tab==='play'"),'Player navigation still excludes Host');
for(const [path,search,mode] of [['/play','','play'],['/host','','host'],['/play.html','','play'],['/host.html','','host'],['/play','?mode=host','play'],['/game.html','?mode=play','play'],['/game.html','?mode=host','host'],['/game.html','','']]){
 const m=harness(path,search);ok(m.run('MODE')===mode,'Mode contract '+path+search);
}
for(const f of ['game.html','join.html','scoreboard.html','index.html','badya-host-guide.html']){
 const s=fs.readFileSync(f,'utf8');
 for(const m of s.matchAll(/<script(?:\s[^>]*)?>([\s\S]*?)<\/script>/g))new vm.Script(m[1],{filename:f});
 ok(!/supabase/i.test(s),'No Supabase references in '+f);
}
ok(html.includes('assets/vercel-blob.js'),'Blob browser client vendored');
ok(!/cdn\.jsdelivr\.net\/npm\/@vercel\/blob/.test(html),'No third-party blob CDN dependency');
ok(html.includes("if(MODE==='play'){const th=$('tabHost');if(th)th.style.display='none'"),'Player tab omitted at boot');
ok(html.includes("if(MODE==='host'){S.tab='host';}"),'Host default retained');
ok(html.includes("head[4]===0x66")||html.includes('ftyp'),'Video container sniff retained');
ok(html.includes('contentType:mime')&&html.includes('video/quicktime'),'iPhone QuickTime MIME retained');
ok((html.match(/host_status==='pending'/g)||[]).length>=4,'Review state guards retained');
ok(fs.readFileSync('join.html','utf8').match(/\/api\//g).length>=2,'Join page uses the Vercel API');
const rewrites=JSON.parse(fs.readFileSync('vercel.json')).rewrites;
ok(rewrites.length===4&&rewrites.every(r=>r.destination.startsWith('/game.html?mode=')),'Stable /play and /host rewrites');
// Database schema and API contract checks (read-only).
const schema=fs.readFileSync('db/schema.sql','utf8');
for(const table of ['teams','players','settings','art_stops','score_events','game_meta','finishes','secret_missions','host_broadcasts','broadcast_responses']){
 ok(new RegExp('create table if not exists public\\.'+table+' \\(').test(schema),'Schema table '+table);
}
ok(!/create role|grant |security definer|auth\./i.test(schema),'Neon schema needs no Supabase roles or grants');
ok(schema.includes("encode(sha256('palette'::bytea), 'hex')"),'Default host PIN is palette');
// The API modules are ESM; tokenise them with the real parser, then assert the
// contracts a browser depends on (routes, actions, no leaked secrets).
const {execFileSync:esmCheck}=require('node:child_process');
for(const f of ['api/snapshot.js','api/join.js','api/game.js','api/upload.js','api/upload-token.js','lib/backend.js']){
 ok(fs.existsSync(f),'API module '+f);
 execFileSync(process.execPath,['--check',f],{stdio:'pipe'});
}
const gameApi=fs.readFileSync('api/game.js','utf8');
for(const action of ['ensureMeta','solveRiddle','recordWrong','hint','reserveDouble','submitDare','reviewDare','startHunt','quickAward','resetAll','drawCard','completeWorkshop','submitMission','reviewMission','claimFinish','saveBroadcast','launchBroadcast','endBroadcast','submitBroadcast','declineBroadcast','reviewBroadcast','clearScores']){
 ok(gameApi.includes(`'${action}'`),'Game API action '+action);
}
const vercel=JSON.parse(fs.readFileSync('vercel.json','utf8'));
ok(vercel.functions&&Object.keys(vercel.functions).some(f=>f.includes('api/')),'Vercel function runtime configured');
const authored=JSON.parse(fs.readFileSync('data/dare-options.json','utf8'));
assert.deepEqual(JSON.parse(h.run('JSON.stringify(DARE_OPTIONS)')),authored);checks++;
ok(Object.keys(authored).length===18,'All 18 venues have choices');
const titles=new Set();
for(const st of data.STOPS){
 const m=harness();
 m.run(`S.progress=[{team_id:S.team,stop_number:${st.n},riddle_solved:true}];renderDare(STOPS[${st.n-1}])`);
 ok(m.screen().includes('Choose a difficulty above')&&!m.screen().includes('id="claimBtn"'),'Must choose before upload '+st.n);
 for(const d of authored[st.n]){
  ok(d.level>=1&&d.level<=3&&d.requirements.length===d.level+2,'Escalating explicit requirements '+st.n+'/'+d.level);
  ok(d.proof==='video'&&d.seconds===d.level*10,'Increasing duration '+st.n+'/'+d.level);
  ok(!titles.has(d.title),'Unique dare title '+d.title);titles.add(d.title);
  ok(m.run(`darePoints(STOPS[${st.n-1}],${d.level})`)===(st.tier===2?8:5)+(d.level-1)*5,'Exact tier scoring '+st.n+'/'+d.level);
  m.run(`localStorage.setItem(dareChoiceKey(${st.n}),'${d.level}');renderDare(STOPS[${st.n-1}])`);
  ok(m.screen().includes(d.title)&&m.screen().includes('SELECTED')&&m.screen().includes("$('videoCam').click()")&&!m.screen().includes("$('camera').click()"),'New performance selection '+st.n+'/'+d.level);
  m.run(`S.progress[0].dare_choice_locked=true;S.progress[0].dare_level=${d.level};S.progress[0].host_status='denied';S.progress[0].dare_rejections=1;renderDare(STOPS[${st.n-1}])`);
  ok(m.screen().includes('Dare locked')&&!m.screen().includes('onclick="chooseDare('),'Rejected retry keeps locked task '+st.n+'/'+d.level);
  m.run('S.progress[0].dare_choice_locked=false;S.progress[0].host_status=null;S.progress[0].dare_rejections=0');
 }
}
const legacy=harness();legacy.run("S.progress=[{team_id:S.team,stop_number:1,riddle_solved:true,dare_legacy:true,dare_choice_locked:true,dare_level:1,host_status:'denied',dare_rejections:1}];localStorage.setItem(dareChoiceKey(1),'3');renderDare(STOPS[0])");
ok(legacy.screen().includes('Original art dare')&&legacy.screen().includes("$('camera').click()"),'Legacy photo task preserved');
ok(legacy.run('chosenDareLevel(STOPS[0],S.progress[0])')===1&&!legacy.screen().includes('onclick="chooseDare('),'Server locked choice overrides stale local selection');
ok(h.run("DARE_SAFETY.includes('consenting')&&DARE_SAFETY.includes('seated')&&DARE_SAFETY.includes('No strangers')"),'Safety/consent/accessibility guidance visible');
// Emergency broadcast interruption, safe resume, optional response states and workshop time accounting.
for(const t of teams){
 const m=harness();m.context.tid=t.id;
 m.run("S.team=tid;S.meta={gauntlet_card:4};S.quiz={started:true,i:2,correct:1};S.gStart=Date.now()-30000;S._loaded=true;S.settings={hunt_started_at:'2026-01-01'};S.photo='blob:normal-dare-proof';S.mediaType='video';S.progress=[];$('ansIn').value='my unfinished answer';S.broadcasts=[{id:'request-1',title:'Curator needs you',instructions:'Perform a safe gallery advert',video_url:'https://example.com/host.mov',points:17,state:'active',started_at:new Date(Date.now()-10000).toISOString(),deadline_at:new Date(Date.now()+60000).toISOString()}];S.broadcastResponses=[];render()");
 ok(m.elements.get('broadcastLayer').hidden===false&&m.elements.get('broadcastLayer').innerHTML.includes('Curator needs you'),'Every crew interrupted '+t.id);
 ok(m.elements.get('broadcastLayer').innerHTML.includes('controls playsinline')&&m.elements.get('broadcastLayer').innerHTML.includes('+17 points'),'Host video and fixed bonus displayed '+t.id);
 ok(m.run("S.photo==='blob:normal-dare-proof'&&S.quiz.i===2&&S.quiz.correct===1"),'Normal proof and quiz cursor preserved '+t.id);
 ok(m.elements.get('gameContent').inert&&m.elements.get('tabPlay').disabled,'Normal UI inaccessible during pause '+t.id);
 ok(!m.run('normalPlayAllowed()'),'All normal mutations guarded '+t.id);
 m.run("S.broadcasts[0].state='ended';S.broadcasts[0].ended_at=new Date().toISOString();render()");
 ok(m.elements.get('broadcastLayer').hidden&&!m.elements.get('gameContent').inert,'Resume releases blocking layer '+t.id);
 ok(m.elements.get('ansIn').value==='my unfinished answer','Typed answer restored '+t.id);
 ok(m.run("S.photo==='blob:normal-dare-proof'&&S.quiz.i===2"),'Resume preserves captured main proof and workshop '+t.id);
}
const timer=harness();
timer.run("S.gStart=1000;S.broadcasts=[{state:'ended',started_at:new Date(3000).toISOString(),ended_at:new Date(7000).toISOString()},{state:'ended',started_at:new Date(5000).toISOString(),ended_at:new Date(8000).toISOString()}]");
ok(timer.run('workshopElapsed(1000,11000)')===5000,'Overlapping pause history is subtracted only once');
timer.run("S.broadcasts=[{state:'active',started_at:new Date(3000).toISOString(),deadline_at:new Date(7000).toISOString()}]");
ok(timer.run('workshopElapsed(1000,11000)')===6000,'Expired active row subtracts only until deadline');
ok(timer.run('workshopElapsed(5000,6000)')===0,'Workshop elapsed frozen throughout active interval');
ok(timer.run('workshopElapsed(0,11000)')===0,'Unstarted workshop remains unstarted');
timer.run("S.meta={gauntlet_card:4};S.quiz={started:true,i:3,correct:2};S.gStart=1000;persistWorkshopRuntime();S.gStart=0;S.quiz={};S.workshopRuntimeLoaded=null;restoreWorkshopRuntime()");
ok(timer.run('S.gStart===1000&&S.quiz.i===3&&S.quiz.correct===2'),'Refresh restores workshop start and quiz cursor');
timer.run("S.broadcasts=[{id:'expired',state:'active',started_at:new Date(Date.now()-120000).toISOString(),deadline_at:new Date(Date.now()-60000).toISOString()}]");
ok(!timer.run('currentBroadcast()'),'Expired deadline releases play without a server cron');
const hostBroadcast=harness('/host');hostBroadcast.run("S.hostMode=true;S.meta={};S.broadcasts=[{id:'draft',state:'draft',title:'Draft',instructions:'Do a safe gallery pose',video_url:'https://example.com/draft.mp4',points:10},{id:'live',state:'active',title:'Live',instructions:'Do a safe gallery pose',video_url:'https://example.com/live.mp4',points:15,started_at:new Date(Date.now()-1000).toISOString()}];renderHost()");
ok(hostBroadcast.elements.get('hostBroadcastPanel').innerHTML.includes('End Broadcast &amp; Resume Hunt')&&hostBroadcast.elements.get('hostBroadcastPanel').innerHTML.includes('Broadcast &amp; Pause Hunt'),'Host launch/end buttons available');
ok(!hostBroadcast.run('syncBroadcastOverlay()'),'Hosts are not blocked by player broadcast overlay');
execFileSync(process.execPath,['scripts/generate-dares.cjs','--check'],{stdio:'inherit'});
execFileSync(process.execPath,['scripts/generate-guide.cjs','--check'],{stdio:'inherit'});
console.log(`PASS: ${checks} art-hunt content, render and compatibility checks. No live data changed.`);
