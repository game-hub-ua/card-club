import test from 'node:test';
import assert from 'node:assert/strict';
import {newGame,rules} from '../games/durak-engine.mjs';
// Original Durak engine, deterministic random stream. No changed game rules.
test('Durak regression: 36 full games across difficulties, deck sizes, team and transfer modes',()=>{
 const original=Math.random;let played=0,draws=0;
 try{
  for(const fmt of ['ffa','team'])for(const lv of ['easy','medium','hard'])for(const mode of ['throw','transfer'])for(const seed of [1,2,3]){
   let x=seed*997+played*131;
   Math.random=()=>{x=(Math.imul(x,1664525)+1013904223)>>>0;return x/4294967296;};
   const k=fmt==='ffa'?(seed===1?2:6):4,deck=[24,36,52][seed-1];
   const c={fmt,lv,mode,deck},seats=Array.from({length:k},(_,i)=>({nick:'Bot '+i,bot:true}));
   const {game:g}=newGame(c,seats,null,'test-'+played);
   const r=rules(g,c);
   let moves=0;
   while(!g.over){
    assert.ok(++moves<20000,'Durak game exceeded step budget');
    r.botMove();
    const live=g.deck.concat(g.p.flatMap(p=>p.hand),g.table.flatMap(t=>[t.a,...(t.d?[t.d]:[])]));
    assert.equal(new Set(live.map(c=>c.id)).size,live.length);
    assert.equal(live.length+g.seen.size,g.n);
    assert.ok(live.every(c=>!g.seen.has(c.id)));
   }
   assert.ok(g.result);draws+=g.result.draw;played++;
  }
 }finally{Math.random=original;}
 assert.equal(played,36);console.log('Durak finished '+played+' games, draws '+draws);
});
