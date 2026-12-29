import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {WITCH_CLUB_RELEASE} from '../witch-release-config.mjs';
import {witchClubEnabled,legacyWitchCallAllowed,legacyWitchRoomRequest} from '../witch-spark/release-policy.mjs';
import {GAME_REGISTRY,distributeStakePot,collectStakeResults} from '../game-registry.mjs';
import {rankedShares} from '../witch-spark/legacy-room.mjs';
const source=path=>fs.readFileSync(new URL('../'+path,import.meta.url),'utf8');
test('Release remains locked; public URL cannot activate; loopback preview remains opt-in',()=>{
 assert.equal(WITCH_CLUB_RELEASE,false);
 for(const local of [false,true])for(const service of [false,true])for(const release of [false,true])for(const search of ['', '?club020a=1','?club020a=0']){
   assert.equal(witchClubEnabled({local,service,release,search}),service&&(local?search==='?club020a=1':release));
 }
 assert.match(source('club-core.js'),/witchClubEnabled\(\{local:isLocal,service:WITCH_SPARK_SOLO,release:WITCH_CLUB_RELEASE,search:location.search\}\)/);
});
test('Common release blocks new legacy debits, reward and execution; legacy sync is recovery-only',()=>{
 for(const action of ['create','join','bots','bet','start','prepare','rematch','tool'])
   assert.equal(legacyWitchCallAllowed(true,'witchRoomAction',{action}),false);
 for(const action of ['inspect','leave','cancel','settle','sync','message','signal'])
   assert.equal(legacyWitchCallAllowed(true,'witchRoomAction',{action}),true);
 for(const name of ['witchPurchase','witchUse','witchBotReward']){
   assert.equal(legacyWitchCallAllowed(true,name,{}),false);
   assert.equal(legacyWitchCallAllowed(false,name,{}),true);
 }
 for(const name of ['witchSoundShop','witchSoundBuy','witchRefund'])
   assert.equal(legacyWitchCallAllowed(true,name,{}),true);
 const r={action:'sync',code:'123456',roundId:'x'};
 assert.deepEqual(legacyWitchRoomRequest(true,r),{...r,action:'recoverRound'});
 assert.equal(legacyWitchRoomRequest(false,r),r);
 assert.equal(r.action,'sync');
 assert.match(source('club-core.js'),/witchOnline\(legacyWitchRoomRequest\(C.witchClubPreviewEnabled,data\)\)/);
 assert.match(source('witch-spark/online-client.mjs'),/c\.action==='recoverRound'&&!v\.witchSparkRounds\?\.\[key\]/);
});
test('Catalog uses registry for every game; test payment announcements are loopback-only',()=>{
 assert.ok(GAME_REGISTRY.witch.statistics);
 assert.match(source('index.html'),/status: Object\.hasOwn\(C\.games, game\.id\) \? 'ready' : 'soon'/);
 assert.match(source('games/witch.html'),/function testNotice\(t\) \{ if\(!\['localhost','127\.0\.0\.1','\[::1\]','localhost\.'\]\.includes\(location\.hostname\)\)return;/);
 assert.doesNotMatch(source('games/witch.html'),/payNotice\(['"`]FIX-/);
});
function* perms(xs){if(!xs.length){yield [];return;}for(let i=0;i<xs.length;i++)for(const rest of perms(xs.filter((_,j)=>i!==j)))yield [xs[i],...rest];}
test('Exhaustive six-seat finish-order and bot mask audit: conservation, no bot credits, individual-refund policy',()=>{
 let cases=0;
 for(const order of perms([0,1,2,3,4,5]))for(let mask=1;mask<64;mask++){
  const loser=order[5],fin=order.slice(0,5),state={gid:'audit',over:true,result:{witch:loser},witch:loser,fin};
  const human=i=>!!(mask&(1<<i)),uids=[0,1,2,3,4,5].filter(human);
  const seats=Object.fromEntries([0,1,2,3,4,5].map(i=>[i,human(i)?{uid:'p'+i}:{bot:true}]));
  for(const amounts of [[0,0,0,0,0,0],[0,1,2,3,5,7],[1000,999,25,10,5,0]]){
   const round={id:'audit',seats,bets:Object.fromEntries(uids.map(i=>['p'+i,{paid:true,amount:amounts[i]}]))};
   const pot=uids.reduce((n,i)=>n+amounts[i],0),out=distributeStakePot('witch',round,state,{k:6,deck:36,lv:1},pot);
   const winners=fin.filter(human);
   if(!human(loser)||!winners.length)assert.equal(out,null);
   else{
    assert.equal(Object.values(out).reduce((a,b)=>a+b,0),pot);
    assert.deepEqual(Object.keys(out).sort(),uids.map(i=>'p'+i).sort());
    assert.equal(out['p'+loser],0);
    assert.ok(Object.values(out).every(n=>Number.isSafeInteger(n)&&n>=0));
    assert.deepEqual(out,rankedShares(pot,fin.map((i,j)=>({uid:'p'+i,weight:[50,20,15,10,5][j],seat:i})).filter(x=>human(x.seat)),uids.map(i=>'p'+i)));
   }
   const result=collectStakeResults('witch',round,state,{k:6,deck:36,lv:1});
   assert.deepEqual(result,Object.fromEntries(uids.map(i=>['p'+i,i===loser?'lose':'win'])));
   cases++;
  }
 }
 assert.equal(cases,136080);
});
