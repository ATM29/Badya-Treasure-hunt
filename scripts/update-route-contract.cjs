// Regenerate tests/route-contract.json from game.html after an intentional
// content change. Review the diff before committing: the contract exists so
// venues, letters and accepted answers cannot drift by accident.
const fs=require('node:fs'),vm=require('node:vm');
const html=fs.readFileSync('game.html','utf8');
const js=[...html.matchAll(/<script(?:\s[^>]*)?>([\s\S]*?)<\/script>/g)].map(m=>m[1]).find(s=>s.includes('const STOPS='));
const preboot=js.slice(0,js.indexOf('/* ============ BOOT'));
const context=vm.createContext({document:{getElementById:()=>({style:{},classList:{},innerHTML:''})},localStorage:{getItem:()=>null,setItem(){},removeItem(){}},location:{pathname:'/play',search:''},URLSearchParams,URL,console,Date,setTimeout(){},setInterval(){},clearInterval(){}});
vm.runInContext(preboot,context);
const stops=JSON.parse(vm.runInContext('JSON.stringify(STOPS)',context)).map(({n,loc,letter,tier,ans})=>({n,loc,letter,tier,ans}));
fs.writeFileSync('tests/route-contract.json',JSON.stringify(stops,null,2)+'\n');
console.log('Route contract updated for',stops.length,'stops.');
