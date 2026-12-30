import test from 'node:test';
import assert from 'node:assert/strict';
import {makeOnlineClient} from '../witch-spark/online-client.mjs';
import {toolRoom,toolProfile,changeReceipt} from '../witch-spark/online-room.mjs';
import {witchTransition} from '../witch-spark/paid-tools.mjs';
import {scanLegacyReceipts,refundLegacySolo,legacyPaidConflict,recoverLegacyBatch,createLegacyRecoveryLoop} from '../witch-spark/legacy-recovery.mjs';
const round='a'.repeat(32),id='1700000000000_'+'b'.repeat(32),soloId='c'.repeat(32),code='123456';
const c={uid:'guest',id,code,roundId:round,gid:round,tool:'shuf',action:'recoverTool'};
const solo={id:soloId,action:'auto',matchId:'old-match'};
const key=code+'_'+round;
const clone=x=>structuredClone(x);
const receipt={code,round,gid:round,tool:'shuf',status:'paid'};
const room=()=>({sparkV1:true,host:'host',roundId:round,economy:'atomic018b',phase:'play',meta:{k:2,deck:36,lv:1},seats:{0:{uid:'host'},1:{uid:'guest'}},state:{gid:round,cnt:[3,3]},bets:{host:{amount:5,confirmed:true,paid:true},guest:{amount:10,confirmed:true,paid:true}}});
function model(r=room(),p={gems:9,witchSparkTools:{[id]:receipt}}){
 const store={'users/guest':clone(p),['rooms/witch_'+code]:clone(r)},auth={currentUser:{uid:'guest'}};
 let failure=null,online=true;
 const snap=v=>({val:()=>clone(v??null)});
 const api=makeOnlineClient({db:{},ref:(_,path)=>path,get:async path=>snap(store[path]),set:async()=>{},auth,connected:()=>online,
 runTransaction:async(path,fn,opts)=>{
  assert.equal(opts.applyLocally,false);const v=fn(clone(store[path]??null));
  if(v===undefined)return {committed:false,snapshot:snap(store[path])};
  store[path]=clone(v);
  if(failure?.path===path&&failure.skip--===0){failure=null;throw Error('lost reply');}
  return {committed:true,snapshot:snap(v)};
 }});
 return {api,store,auth,profile:()=>store['users/guest'],room:()=>store['rooms/witch_'+code],fault:(path,skip=0)=>failure={path,skip},disconnect:()=>online=false};
}
test('Historical paid tool without accepted evidence is fenced and refunded once',async()=>{
 const m=model();assert.equal((await m.api(c)).result,'refunded');assert.equal(m.profile().gems,10);
 assert.equal(m.room().toolRejected.guest[id],true);assert.equal(m.room().actions,undefined);
 assert.equal(toolRoom(m.room(),{...c,action:'tool'}).result,'rejected');
 await m.api(c);assert.equal(m.profile().gems,10);
});
test('Lost room rejection reply recovered without re-executing or extra debit',async()=>{
 const m=model();m.fault('rooms/witch_'+code);await assert.rejects(m.api(c));assert.equal(m.profile().gems,9);
 assert.equal((await m.api(c)).result,'refunded');assert.equal(m.profile().gems,10);
});
test('Lost refund reply is idempotent',async()=>{
 const m=model();m.room().toolRejected={guest:{[id]:true}};
 m.fault('users/guest',1);await assert.rejects(m.api(c));assert.equal(m.profile().gems,10);
 assert.equal((await m.api(c)).result,'refunded');assert.equal(m.profile().gems,10);
});
test('Accepted legacy tool is consumed, never requeued or refunded',async()=>{
 const r=room();r.tools={guest:{[id]:'shuf'}};const m=model(r);
 assert.equal((await m.api(c)).result,'used');assert.equal(m.profile().gems,9);assert.equal(m.room().actions,undefined);
 await m.api(c);assert.equal(m.profile().gems,9);
});
test('Missing, replaced, contradictory or nonplaying room holds ambiguous historical tool',async()=>{
 const both=room();both.tools={guest:{[id]:'shuf'}};both.toolRejected={guest:{[id]:true}};
 for(const r of [null,{...room(),roundId:'d'.repeat(32)},both,{...room(),phase:'aborted'}]){
  const m=model(r);await assert.rejects(m.api(c));assert.equal(m.profile().gems,9);assert.equal(m.profile().witchSparkTools[id].status,'paid');
 }
});
test('Historical rejected marker is repeatable; conflicting gid or overflow cannot refund',()=>{
 const r=room();r.toolRejected={guest:{[id]:true}};assert.equal(toolRoom(r,c).result,'rejected');
 assert.equal(toolProfile({gems:9,witchSparkTools:{[id]:receipt}},{...c,gid:'wrong'},'refunded'),undefined);
 assert.equal(toolProfile({gems:Number.MAX_SAFE_INTEGER,witchSparkTools:{[id]:receipt}},c,'refunded'),undefined);
});
test('Historical solo paid refund is atomic and used stays used',()=>{
 const p=witchTransition({gems:10},solo,'reserve');
 const used=witchTransition(clone(p),solo,'use');assert.equal(refundLegacySolo(used,solo).gems,9);
 const refunded=refundLegacySolo(clone(p),solo);assert.equal(refunded.gems,10);
 assert.equal(refundLegacySolo(refunded,solo).gems,10);assert.equal(witchTransition(refunded,solo,'use'),undefined);
});
test('Old and common paid IDs cannot start a second debit',()=>{
 const p={gems:10,gemOperations:{['op_paid-'+soloId]:{} ,['op_paid-'+id]:{}}};
 assert.equal(witchTransition(clone(p),solo,'reserve'),undefined);
 assert.equal(toolProfile(p,c,'reserve'),undefined);
 const old={witchPurchaseReceipts:{[soloId]:{}},witchSparkTools:{[id]:receipt}};
 assert.equal(legacyPaidConflict(old,{game:'witch',id:soloId}),true);
 assert.equal(legacyPaidConflict(old,{game:'witch',id}),true);
 assert.equal(legacyPaidConflict(old,{game:'war',id}),false);
});
test('Legacy stake refund once, zero stake, missing receipt recovery never debits',async()=>{
 for(const amount of [0,10]){
  const r=room();r.phase='aborted';r.bets.guest.amount=amount;
  const m=model(r,{gems:90,witchSparkRounds:{[key]:{code,round,amount,status:'paid'}}});
  const cmd={code,roundId:round,action:'recoverRound'};
  await m.api(cmd);await m.api(cmd);assert.equal(m.profile().gems,90+amount);assert.equal(m.profile().witchSparkRounds[key].acked,true);
 }
 const r=room();r.phase='paying';const m=model(r,{gems:100});
 await assert.rejects(m.api({code,roundId:round,action:'recoverRound'}));assert.equal(m.profile().gems,100);
});
test('Old finish respects exact ranked bank, stats once; corrupt payout withheld',()=>{
 const r=room();r.state={gid:round,over:1,witch:0,fin:[1]};r.payoutDone=true;r.shares={host:0,guest:15};
 const p={gems:90,witchSparkRounds:{[key]:{code,round,amount:10,status:'paid'}}};
 assert.equal(changeReceipt(p,{...r,shares:{host:0,guest:999}},code,'guest'),undefined);
 const paid=changeReceipt(p,r,code,'guest');assert.equal(paid.gems,105);assert.equal(paid.witchStats.online.played,1);
 assert.equal(changeReceipt(paid,r,code,'guest'),undefined);
});
test('Batch is bounded, skips malformed IDs, stops after auth switch',async()=>{
 const p={witchSparkTools:{[id]:receipt,bad:receipt},witchPurchaseReceipts:{[soloId]:{version:9,action:'auto',matchId:'old-match',cost:1,status:'paid'}}};
 assert.equal(scanLegacyReceipts(p).ambiguous.length,1);
 let current='guest',called=0;
 const result=await recoverLegacyBatch({uid:'guest',profile:p,currentUid:()=>current,connected:()=>true,online:async()=>{called++;current='other';},refundSolo:async()=>{called++;}});
 assert.equal(called,1);assert.equal(result.results.length,1);
});

function virtualClock(){
 let id=0;const tasks=new Map();
 return {setTimer:fn=>{tasks.set(++id,fn);return id;},clearTimer:i=>tasks.delete(i),
  count:()=>tasks.size,tick:async()=>{const [i,fn]=tasks.entries().next().value||[];if(fn){tasks.delete(i);await fn();}}};
}
test('PR3 review: periodic legacy recovery drains more than one batch without profile events, retries a failed receipt',async()=>{
 const clock=virtualClock(),p={gems:0,witchPurchaseReceipts:{}};
 for(let i=0;i<29;i++)p.witchPurchaseReceipts[i.toString(16).padStart(32,'0')]={version:9,action:'auto',matchId:'match-'+i,cost:1,status:'paid'};
 let reads=0,batches=0,failed=false;
 const loop=createLegacyRecoveryLoop({...clock,currentUid:()=>'guest',connected:()=>true,
  readProfile:async()=>{reads++;return clone(p);},
  runBatch:({uid,profile,cursor,isCurrent})=>{
   batches++;return recoverLegacyBatch({uid,profile,cursor,currentUid:()=>isCurrent()?uid:null,connected:isCurrent,online:async()=>{},
    refundSolo:async(_,c)=>{
     if(c.matchId==='match-0'&&!failed){failed=true;throw Error('simulated interruption');}
     const next=refundLegacySolo(p,c);Object.assign(p,next);return {result:'refunded'};
    }});
  }});
 loop.wake('guest'); // no other events
 for(let i=0;i<10&&clock.count();i++)await clock.tick();
 assert.ok(failed);assert.ok(batches>=3);assert.ok(reads>batches);
 assert.equal(scanLegacyReceipts(p).pending.length,0);assert.equal(p.gems,29);assert.equal(clock.count(),0);
});
test('PR3 review: legacy loop retries read failure, stops offline and resumes with current account only',async()=>{
 const clock=virtualClock();let uid='guest',online=true,reads=0,batches=0;
 const p={gems:0,witchPurchaseReceipts:{[soloId]:{version:9,action:'auto',matchId:'old-match',cost:1,status:'paid'}}};
 const loop=createLegacyRecoveryLoop({...clock,currentUid:()=>uid,connected:()=>online,
  readProfile:async()=>{if(++reads===1)throw Error('temporary offline');return clone(p);},
  runBatch:async({isCurrent})=>{assert.ok(isCurrent());batches++;Object.assign(p,refundLegacySolo(p,solo));return {cursor:0};}});
 loop.wake(uid);await clock.tick();assert.equal(clock.count(),1);assert.equal(batches,0);
 online=false;await clock.tick();assert.equal(clock.count(),0);
 online=true;loop.wake(uid);await clock.tick();assert.equal(batches,1);assert.equal(p.gems,1);
 uid='other';loop.reset();await clock.tick();assert.equal(batches,1);assert.equal(clock.count(),0);
});
test('PR3 review: late legacy batch cannot cross logout and re-login even with same uid',async()=>{
 const clock=virtualClock();let resolve,called=0;
 const p={witchPurchaseReceipts:{[soloId]:{version:9,action:'auto',matchId:'old-match',cost:1,status:'paid'}}};
 const loop=createLegacyRecoveryLoop({...clock,currentUid:()=>'guest',connected:()=>true,
  readProfile:()=>new Promise(r=>resolve=r),runBatch:async()=>{called++;return {cursor:0};}});
 loop.wake('guest');const pending=clock.tick();loop.reset();resolve(p);await pending;
 assert.equal(called,0);assert.equal(clock.count(),0);
});
