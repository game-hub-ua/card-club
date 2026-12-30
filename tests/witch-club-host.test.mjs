import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import fs from 'node:fs';
import {makeHostPlan,hostPlanMatches,hostPlanRetryable,pendingMoveStatus} from '../witch-spark/club-host.mjs';
import {publicEvent,privateEvents} from '../witch-spark/voice-events.mjs';
import {clubChatChange} from '../witch-spark/club-room.mjs';
const html=fs.readFileSync(new URL('../games/witch.html',import.meta.url),'utf8');
const core=html.split('// @@CORE_BEGIN')[1].split('// @@CORE_END')[0];
function engine(){
 const ctx=vm.createContext({console,CC:{getLang:()=> 'en'},m:(k,...p)=>[k,...p].join(' '),captureTransition:null,CLUB:true,
   reactDraw(){},reactShuf(){},stopTimer(){},step(notes){ctx.notes=JSON.parse(JSON.stringify(notes));}});
 vm.runInContext(core+'\nthis.api={setup:(k,deck,lv)=>{ROOM="123456";RS={seats:Object.fromEntries(Array.from({length:k},(_,i)=>[i,i===0?{uid:"a",nick:"A"}:{bot:true,nick:"B"+i}]))};G=buildGame({k,deck,lv});G.gid="round";let notes=[];startPairs(notes);return G;},game:()=>G,draw:actDraw,pair:actPair,auto:actAuto,shuffle:actShuffle,findPair,botPick,valid:()=>G};',ctx);
 return {ctx,...ctx.api};
}
const createPlan=(e,expected,writeId='write1')=>makeHostPlan({game:e.game(),notes:e.ctx.notes||[],expected,writeId,
 publicNote:n=>[n.k,'public',publicEvent(n.e)],privateEvents,message:'public'});
test('Real Witch engine: 40 full matches of 2/6 players; manual pairs and bot draws preserve cards',()=>{
 for(const [deck,k] of [[36,2],[36,6],[52,2]])for(let j=0;j<14;j++){
  const e=engine();e.setup(k,deck,[1,2,3][j%3]);let steps=0;
  while(!e.game().over&&steps++<20000){
   const g=e.game();
   if(g.stage==='pairs'){const pair=e.findPair(g.p[0].hand);assert.ok(pair);assert.equal(e.pair(0,...pair),true);}
   else if(g.sub==='draw')assert.equal(e.draw(g.turn,g.turn===0?0:e.botPick()),true);
   else{const pair=e.findPair(g.p[g.turn].hand);assert.ok(pair);assert.equal(e.pair(g.turn,...pair),true);}
   const cards=g.p.flatMap(x=>x.hand);
   assert.equal(cards.length+2*g.disc,deck);assert.equal(new Set(cards.map(x=>x.id)).size,cards.length);
  }
  assert.ok(e.game().over,'game must end');assert.equal(e.game().fin.length,k-1);
  // Even deck, pair discards, and the unpairable Queen of Spades leave two queens.
  const remaining=e.game().p.flatMap(p=>p.hand);
  assert.equal(remaining.length,2);assert.ok(remaining.some(c=>c.id==='s12'));
  assert.ok(remaining.every(c=>c.v===12));
  const plan=createPlan(e,steps,'end');assert.equal(plan.patch.state.result.witch,e.game().witch);
 }
});
test('Real engine paid shuffle changes order, keeps all cards, public notes hide private values',()=>{
 const e=engine();e.setup(6,36,3);const g=e.game(),before=g.p[0].hand.map(x=>x.id);
 assert.equal(e.shuffle(0),true);const p=createPlan(e,1);
 assert.notDeepEqual(p.patch.hands.a,before);assert.deepEqual([...p.patch.hands.a].sort(),[...before].sort());
 const prepared=JSON.stringify(p.patch.state);assert.equal(prepared.includes('"card"'),false);
 assert.deepEqual(p.patch.state.ver,2);
});
test('Host plan retry is immutable; matching revision alone does not prove write identity',()=>{
 const e=engine();e.setup(2,36,1);const p=createPlan(e,null,'write-a');
 assert.equal(hostPlanMatches(p,p.patch.state),true);
 assert.equal(hostPlanMatches(p,{...p.patch.state,writeId:'write-b'}),false);
 assert.equal(hostPlanRetryable(p,{stakeRound:{phase:'play',id:'round'}}),true);
 assert.equal(hostPlanRetryable(p,{stakeRound:{phase:'play',id:'round'},state:p.patch.state}),false);
 assert.equal(hostPlanRetryable(p,{stakeRound:{phase:'aborted',id:'round'}}),false);
});
test('Queued move waits for receipt and never replays after revision or phase changes',()=>{
 const cmd={round:'r',revision:1,id:'op'};
 const view={roundId:'r',actualPhase:'play',state:{ver:1}};
 assert.equal(pendingMoveStatus(cmd,view),'retry');
 assert.equal(pendingMoveStatus(cmd,{...view,ownActions:{op:{}}}),'queued');
 assert.equal(pendingMoveStatus(cmd,{...view,ownActionAcks:{op:{rejected:false}}}),'done');
 assert.equal(pendingMoveStatus(cmd,{...view,state:{ver:2}}),'stale');
 assert.equal(pendingMoveStatus(cmd,{...view,actualPhase:'over'}),'closed');
});
test('Club chat reuses text/voice/signal checks but never changes finance or hands',()=>{
 const room={protocol:'club-stakes-v1',host:'a',meta:{k:2,deck:36,lv:1},stakeRound:{host:'a',phase:'play',id:'r',seats:{0:{uid:'a',nick:'A'},1:{bot:true,nick:'Bot'}},bets:{a:{amount:5,paid:true}}},state:{gid:'r',ver:1},hands:{a:['s12']},paidActionDecisions:{a:{p:{state:'executed'}}}};
 const c={uid:'a',code:'123456',action:'message',now:Date.now(),id:Date.now()+'_'+'a'.repeat(32),text:'Hello'};
 const next=clubChatChange(room,c);assert.equal(next.chat[c.id].text,'Hello');
 assert.deepEqual(next.stakeRound,room.stakeRound);assert.deepEqual(next.paidActionDecisions,room.paidActionDecisions);assert.deepEqual(next.hands,room.hands);
 assert.equal(clubChatChange(room,{...c,uid:'other'}),undefined);
 assert.equal(clubChatChange(room,{...c,action:'bet'}),undefined);
 assert.equal(clubChatChange(room,{...c,text:'x'.repeat(201)}),undefined);
 const signal=clubChatChange(room,{...c,action:'signal',q:5,bot:true,seat:1});
 assert.equal(signal.signals[c.id].bot,1);assert.equal(signal.chat,undefined);
});
