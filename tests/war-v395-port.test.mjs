import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import {randomUUID} from 'node:crypto';
const html=fs.readFileSync(new URL('../games/war.html',import.meta.url),'utf8');
const core=html.split('// @@CORE_BEGIN\n')[1].split('// @@CORE_END')[0];
const sandbox=vm.createContext({crypto:{randomUUID},m:(...a)=>a.join(' '),fc:c=>String(c.v),step(){},warSnapshot(){return {}},stopTimer(){}});
vm.runInContext(core,sandbox);
const run=s=>vm.runInContext(s,sandbox);
for (const [low,deck] of [[6,36],[2,52]]) {
 assert.equal(run(`winningRank([${low},14],${deck})`),low);
 assert.equal(run(`winningRank([${low},${low+1}],${deck})`),low+1);
 assert.equal(run(`winningRank([14,13],${deck})`),14);
}
assert.equal(run("(()=>{const i=[0,8,1,2];return resolveReserve([0,1],36,()=>i.shift()).draws.length})()"),2);
const configs=[[36,2],[36,3],[36,4],[36,6],[52,2],[52,4]];
let completed=0, reserves=0,max=0;
for(const [deck,k] of configs)for(const lv of [1,2])for(let seed=0;seed<20;seed++){
 const result=run(`(()=>{
  ROOM='local-simulation';RS={};ME=0;cur={deck:${deck},k:${k},lv:${lv}};warRandom=seeded(${seed});
  G=buildGame(cur);newRound();let moves=0;
  while(!G.over){
   if(++moves>100000)throw Error('simulation limit');
   const seat=G.need.find(i=>!G.acted.includes(i));if(seat===undefined)throw Error('stalled');
   if(!flip(seat))throw Error('invalid step');
   const all=G.p.flatMap(p=>p.hand).concat(G.table.map(t=>t.c));
   if(all.length!==cur.deck||new Set(all.map(c=>c?.id)).size!==cur.deck||all.some(c=>!c||c.id.startsWith('reserve:')))throw Error('card conservation');
  }
  return {moves,rounds:G.rounds,winner:G.result.w,total:G.p[G.result.w]?.hand.length,reserved:!!G.reserveDecision,draw:G.result.draw};
 })()`);
 assert.equal(result.draw,0);
 assert.equal(result.total,deck);
 assert.ok(result.winner>=0);
 max=Math.max(max,result.rounds);reserves+=+result.reserved;completed++;
}
assert.equal(completed,240);
for(const lang of ['uk','en','ru','de']){assert.match(html,new RegExp('X\\.'+lang+'\\.reserveDraw'));assert.match(html,new RegExp('X\\.'+lang+'\\.reserveDecision'));}
assert.doesNotMatch(core,/MAXR|drawRound/);
console.log(`PASS ${completed} deterministic full games, card conservation, ${reserves} games using reserve, max ${max} rounds; all four announcement languages present.`);
// Actual legacy resolution after two equal final cards.
assert.equal(run(`(()=>{
 cur={deck:36,k:2,lv:2};ROOM='test';RS={};warRandom=seeded(29);G=buildGame(cur);
 const a=G.p[0].hand[0];const b=G.p.flatMap(p=>p.hand).find(c=>c.v===a.v&&c.id!==a.id);
 G.p[0].hand=[a];G.p[1].hand=[b];newRound();flip(0);flip(1);
 return G.over&&G.reserveDecision.draws.length>=1&&G.p[G.result.w].hand.length===2;
})()`),true);
// Do not end merely because the round counter exceeds 1500.
assert.equal(run(`(()=>{
 cur={deck:36,k:2,lv:1};ROOM='test';RS={};warRandom=seeded(7);G=buildGame(cur);G.rounds=1500;after([]);
 return G.over===false&&G.rounds===1501;
})()`),true);
console.log('PASS exact equal final-card scenario and 1500-round boundary.');
