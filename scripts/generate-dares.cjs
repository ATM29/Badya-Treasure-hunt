// Embed the authored source in the standalone phone game, without a runtime fetch.
const fs=require('node:fs'),assert=require('node:assert/strict');
const options=JSON.parse(fs.readFileSync('data/dare-options.json','utf8'));
assert.equal(Object.keys(options).length,18);
for(let n=1;n<=18;n++){
 assert.equal(options[n].length,3);
 options[n].forEach((d,i)=>{assert.equal(d.level,i+1);assert.equal(d.seconds,[10,20,30][i]);assert.equal(d.proof,'video');assert.ok(d.title&&d.requirements.length===i+3);});
}
const path='game.html',html=fs.readFileSync(path,'utf8');
const generated='/* DARE OPTIONS START */\nconst DARE_OPTIONS='+JSON.stringify(options,null,2)+';\n/* DARE OPTIONS END */';
if(process.argv.includes('--check')){
 assert.ok(html.includes(generated),'Dare options out of sync. Run node scripts/generate-dares.cjs');
 console.log('54 authored dare options match the phone game.');
}else{
 const next=html.includes('/* DARE OPTIONS START */')?html.replace(/\/\* DARE OPTIONS START \*\/[\s\S]*?\/\* DARE OPTIONS END \*\//,generated):html.replace('const GCARDS=',generated+'\n\nconst GCARDS=');
 fs.writeFileSync(path,next);console.log('54 dare options embedded.');
}
