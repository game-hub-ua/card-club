// Unit/in-memory transaction model. No Firebase import, network, or production database.
// Executes the actual core transaction callbacks, not a copied implementation.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { randomUUID } from 'node:crypto';
import * as registry from '../game-registry.mjs';
import { legacyPaidConflict } from '../witch-spark/legacy-recovery.mjs';
import { createPaidActions } from '../core/paid-actions.mjs';
import { makeWitchClubRoom, projectWitchClubRoom, canResumeWitchHost, witchClubRoomPath } from '../witch-spark/club-room.mjs';
import { recordClubOutcome } from '../witch-spark/club-stats.mjs';
import { transition as legacySoloReward, chances, coefficient } from '../witch-spark/witch-reward.mjs';
const source=fs.readFileSync(new URL('../club-core.js',import.meta.url),'utf8');
const code=source.slice(source.indexOf('const isGemAmount ='),source.indexOf('// ---------- мова та переклади'));
const copy=v=>v===undefined?undefined:JSON.parse(JSON.stringify(v));
const uid='a', room='123456', id='c0000000-0000-4000-8000-000000000001';
const profile=(gems=100)=>({gems, games:0, streak:0});
const roundPath='rooms/witch/'+room+'/stakeRound';
const userPath=u=>'users/'+u;
const operationKey='op_stake-witch-'+room+'-'+id;
function model(lv=1, amounts=[0,10], sharedData=null, initialUid=uid){
 const players='abcdef'.slice(0,amounts.length).split('');
 const baseRound={id,host:uid,phase:'betting',seats:Object.fromEntries(players.map((uid,i)=>[i,{uid,nick:uid}])),
   stakeConfig:{...registry.getStakeConfig('witch',lv),game:'witch',difficulty:lv},
   bets:Object.fromEntries(players.map((uid,i)=>[uid,{amount:amounts[i],confirmed:true}]))};
 const data=sharedData??{users:Object.fromEntries(players.map(uid=>[uid,profile()])),rooms:{witch:{[room]:{protocol:'club-stakes-v1',host:'a',meta:{k:players.length,deck:36,lv},stakeRound:baseRound}}}};
 const read=path=>path.split('/').reduce((v,k)=>v?.[k],data)??null;
 const write=(path,value)=>{const keys=path.split('/');let node=data;for(const k of keys.slice(0,-1))node=node[k]??={};if(value===null)delete node[keys.at(-1)];else node[keys.at(-1)]=copy(value);};
 const snap=v=>({val:()=>copy(v),exists:()=>v!==null});
 const auth={currentUser:{uid:initialUid}};
 const listeners=new Map();
 let failAfter=null, randomValue=0;
 const ctx=vm.createContext({...registry,createPaidActions,legacyPaidConflict,document:{addEventListener(){}},window:{addEventListener(){}},recordClubOutcome,C:{isValidStake:registry.isValidStake},auth,db:{},crypto:{randomUUID},
   ref:(_,path)=>path, get:async path=>snap(read(path)),
   serverTimestamp:()=>Date.now(),onDisconnect:()=>({set:async()=>{},cancel:async()=>{}}),
   onValue:(path,fn)=>{listeners.set(path,fn);return ()=>listeners.delete(path);},
   runTransaction:async(path,fn)=>{const next=fn(copy(read(path)));if(next===undefined)return {committed:false,snapshot:snap(read(path))};
     write(path,next);if(failAfter===path){failAfter=null;throw Error('simulated lost acknowledgement');}
     return {committed:true,snapshot:snap(read(path))};},
   dailyConnected:true,dailyServerOffset:0,stakeConnectionEpoch:1,Date,console,randomInt:()=>randomValue,
   hex:s=>Buffer.from(s).toString('hex'),setTimeout,clearTimeout});
 vm.runInContext(code+'\nannounceStakeRefund = () => {};',ctx);
 const C=ctx.C, getRound=()=>read(roundPath), context=u=>({game:'witch',room,uid:u,clientId:'host-client'}),
   login=u=>{auth.currentUser={uid:u};return context(u);},
   settle=(u,recover=false)=>{const c=login(u);return ctx.settleStake(c,copy(getRound()),recover);},
   activeHost=()=>{const c=login('a');getRound().startedBy='host-client';getRound().hostSession={clientId:c.clientId,connection:'active'};
    c.hostConnection={id:getRound().id,epoch:1,connection:'active'};return c;},
   finish=async(witch=1,fin=[1-witch])=>C.stakes.publish(activeHost(),id,null,{state:{ver:1,gid:id,over:1,witch,result:{witch},fin}}),
   own=u=>read(userPath(u)), fault=path=>{failAfter=path;};
 const debit=(u,amount,cancel=false)=>{login(u);return C.applyGemOperation(operationKey.slice(3),-amount,{uid:u,game:'witch',room,round:id,cancel,financialRound:getRound()});};
 return {C,ctx,data,read,write,getRound,login,settle,finish,activeHost,own,fault,debit,auth,listeners,random:n=>{randomValue=n;}};
}
test('Free stake receipt is idempotent, ordinary zero and wrong difficulty are rejected',async()=>{
 const m=model();
 await assert.rejects(m.C.applyGemOperation('ordinary',0),/invalid-gem-amount/);
 await assert.rejects(m.C.applyGemOperation('other',0,{game:'war'}),/invalid-gem-amount/);
 const r=await m.debit('a',0);assert.equal(r.state,'paid');
 assert.equal(m.own('a').gems,100);
 assert.equal((await m.debit('a',0)).alreadyApplied,true);
 assert.equal(m.own('a').gemOperations[operationKey].delta,0);
 const medium=model(3,[5,5]);await assert.rejects(medium.debit('a',0),/invalid-stake-amount/);
});
test('Cancel a zero participation before debit, delayed debit cannot reopen it',async()=>{
 const m=model();
 assert.equal((await m.debit('a',0,true)).state,'cancelled');
 assert.equal((await m.debit('a',0)).state,'cancelled');
 assert.equal(m.own('a').gems,100);
});
test('Mixed bank: both participants settle exactly once, zero stake winner gets bank',async()=>{
 const m=model();m.getRound().phase='paying';
 await m.settle('a');await m.settle('b');assert.equal(m.own('b').gems,90);
 assert.equal(m.ctx.stakePhase('witch',m.getRound()),'play');m.getRound().phase='play';
 assert.equal((await m.finish()).committed,true);
 assert.deepEqual(m.getRound().payouts,{a:10,b:0});
 await m.settle('a');await m.settle('a');await m.settle('b');await m.settle('b');
 assert.equal(m.own('a').gems,110);assert.equal(m.own('b').gems,90);
 assert.equal(m.own('a').witchStats.online.wins,1);assert.equal(m.own('b').witchStats.online.losses,1);
 assert.equal(m.own('a').witchStats.online.net,10);assert.equal(m.own('b').witchStats.online.net,-10);
 assert.equal(m.getRound().bets.a.settled,true);assert.equal(m.own('a').gemOperations[operationKey].state,'settled');
});
test('Round with only free participation has zero payout and still records outcomes',async()=>{
 const m=model(1,[0,0]);m.getRound().phase='paying';await m.settle('a');await m.settle('b');
 m.getRound().phase='play';await m.finish();await m.settle('a');await m.settle('b');
 assert.equal(m.own('a').gems,100);assert.equal(m.own('b').gems,100);
 assert.equal(m.own('a').witchStats.online.played,1);assert.equal(m.own('b').witchStats.online.played,1);
});
test('Lost acknowledgement after free participation: recovery publishes paid marker without another debit',async()=>{
 const m=model();m.getRound().phase='paying';m.fault(userPath('a'));
 await assert.rejects(m.settle('a'),/lost acknowledgement/);
 assert.equal(m.own('a').gemOperations[operationKey].state,'paid');
 assert.equal(m.getRound().bets.a.paid,undefined);
 await m.settle('a',true);
 assert.equal(m.getRound().bets.a.paid,true);assert.equal(m.own('a').gems,100);
});
test('Lost acknowledgement after payout: retry closes receipt, preserves payout and statistics',async()=>{
 const m=model();m.getRound().phase='paying';await m.settle('a');await m.settle('b');m.getRound().phase='play';await m.finish();
 m.fault(userPath('a'));await assert.rejects(m.settle('a'),/lost acknowledgement/);
 assert.equal(m.own('a').gems,110);assert.equal(m.getRound().bets.a.settled,undefined);
 await m.settle('a');assert.equal(m.own('a').gems,110);assert.equal(m.own('a').games,1);
 assert.equal(m.own('a').gemOperations[operationKey].refundSettled,true);
});
test('Cancellation refunds positive stakes once and closes zero receipts without credit',async()=>{
 const m=model();m.getRound().phase='paying';await m.settle('a');await m.settle('b');m.getRound().phase='aborted';
 m.fault(userPath('b'));await assert.rejects(m.settle('b'),/lost acknowledgement/);
 await m.settle('b');await m.settle('a');await m.settle('a');
 assert.equal(m.own('b').gems,100);assert.equal(m.own('a').gems,100);
 assert.equal(m.own('a').gemOperations[operationKey].state,'refunded');
 assert.equal(m.own('a').games,0);assert.equal(m.own('b').games,0);
});
test('Insufficient balance does not debit; account change prevents another account operation',async()=>{
 const m=model(3,[10,10]);m.own('a').gems=5;m.getRound().phase='paying';await m.settle('a');
 assert.equal(m.own('a').gems,5);assert.equal(m.ctx.stakePhase('witch',m.getRound()),'aborted');
 m.login('b');await assert.rejects(m.C.applyGemOperation('test',-1,{uid:'a',game:'war'}),/no-auth/);
});
test('Confirmed five-minute host absence cancels a new Witch round; earlier or stale absence does not',async()=>{
 const m=model();m.getRound().phase='paying';
 m.getRound().hostSession={connection:'old',clientId:'host-client'};
 m.getRound().hostDisconnects={old:Date.now()-290000};
 const c=m.login('b');
 assert.equal((await m.ctx.cancelDisconnectedHost(c,copy(m.getRound()))).committed,false);
 m.getRound().hostDisconnects.old=Date.now()-300100;
 const stale=copy(m.getRound());
 m.getRound().hostSession.connection='new';
 assert.equal((await m.ctx.cancelDisconnectedHost(c,stale)).committed,false);
 m.getRound().hostSession.connection='old';
 assert.equal((await m.ctx.cancelDisconnectedHost(c,copy(m.getRound()))).committed,true);
 assert.equal(m.getRound().phase,'aborted');
});
test('New round snapshot is captured inside open transaction; old games need no snapshot',async()=>{
 const m=model(3,[5,5]);const r=m.getRound();m.write(roundPath,{host:r.host,seats:r.seats,phase:'lobby'});
 await m.C.stakes.draftBet(m.login('a'),5);
 const tx=await m.C.stakes.open(m.login('a'),{phase:'lobby'});assert.equal(tx.committed,true);
 const n=m.getRound();assert.equal(n.stakeConfig.min,5);assert.equal(n.stakeConfig.difficulty,3);
 assert.equal((await m.C.stakes.bet(m.login('a'),n.id,0,true)).committed,false);
 assert.equal((await m.C.stakes.bet(m.login('a'),n.id,5,true)).committed,true);
});

test('Six full core settlements conserve total balance and write each statistic once',async()=>{
 const m=model(1,[10,20,30,40,50,60]);m.getRound().phase='paying';
 for(const u of 'abcdef')await m.settle(u);
 m.getRound().phase='play';m.getRound().startedBy='host-client';
 const tx=await m.finish(5,[0,1,2,3,4]);
 assert.equal(tx.committed,true);assert.deepEqual(m.getRound().payouts,{a:105,b:42,c:32,d:21,e:10,f:0});
 for(const u of 'abcdef'){await m.settle(u);await m.settle(u);assert.equal(m.own(u).games,1);}
 assert.equal([...('abcdef')].reduce((sum,u)=>sum+m.own(u).gems,0),600);
 assert.equal(m.own('a').gems,195);assert.equal(m.own('f').gems,40);
});
test('Bot Witch: common refund mechanism restores own bet and records the human win once',async()=>{
 const m=model(1,[10,20]);m.getRound().seats[1]={bot:true};delete m.getRound().bets.b;
 m.getRound().phase='paying';await m.settle('a');assert.equal(m.own('a').gems,90);
 m.getRound().phase='play';await m.finish();
 assert.equal(m.getRound().refund,true);assert.equal(m.getRound().payouts,undefined);
 await m.settle('a');await m.settle('a');assert.equal(m.own('a').gems,100);
 assert.equal(m.own('a').witchStats.online.wins,1);assert.equal(m.own('a').games,1);
});

test('ClubCore paid-actions shares the existing gemOperations balance and ordinary ID conflict protection',async()=>{
 const m=model(),c={uid:'a',id:'paid-test',game:'witch',round:id,action:'auto',mode:'solo',room:'',cost:1};
 await m.C.paidActions.saveSoloCheckpoint({uid:'a',game:'witch',round:id,expectedRevision:null,revision:'initial',state:{auto:false}});
 assert.equal((await m.C.paidActions.reserve(c)).state,'reserved');
 assert.equal(m.own('a').gems,99);
 assert.equal(m.own('a').gemOperations['op_paid-paid-test'].state,'reserved');
 await assert.rejects(m.C.applyGemOperation('paid-paid-test',-1),/gem-operation-conflict/);
 await m.C.applyGemOperation('ordinary-test',2);assert.equal(m.own('a').gems,101);
 assert.equal((await m.C.paidActions.refund(c)).state,'refunded');assert.equal(m.own('a').gems,102);
 assert.equal(m.own('a').gemOperations['op_ordinary-test'],2);
 assert.equal(m.own('a').gemOperations['op_paid-paid-test'].state,'refunded');
});
test('Rematch preserves decision evidence for a previous round',async()=>{
 const m=model();m.getRound().phase='paying';await m.settle('a');await m.settle('b');m.getRound().phase='play';await m.finish();await m.settle('a');await m.settle('b');
 const path='rooms/witch/'+room;const existing=m.read(path);
 m.write(path,{...existing,paidActionDecisions:{a:{old:{kind:'paidAction-v1',state:'executed',revision:42}}}});
 const before=m.getRound();await m.C.stakes.resetLobby(m.login('a'),before.id);
 await m.C.stakes.draftBet(m.login('a'),0);const tx=await m.C.stakes.open(m.login('a'),m.getRound());assert.equal(tx.committed,true);
 assert.equal(m.read(path).paidActionDecisions.a.old.state,'executed');
 assert.notEqual(m.getRound().id,before.id);
});

test('Witch finalization and lobby leave cannot erase retained paid-action decisions',async()=>{
 const m=model();m.getRound().phase='paying';await m.settle('a');await m.settle('b');m.getRound().phase='play';m.getRound().startedBy='host-client';
 const path='rooms/witch/'+room,ev={a:{old:{kind:'paidAction-v1',state:'executed',revision:42}}};
 m.write(path,{...m.read(path),paidActionDecisions:ev});
 assert.throws(()=>m.C.stakes.publish(m.activeHost(),id,null,{state:{ver:1,gid:id,over:1,witch:1,result:{witch:1},fin:[0]},paidActionDecisions:null}),/invalid-game-revision/);
 const tx=await m.finish();
 assert.equal(tx.committed,true);assert.deepEqual(m.read(path).paidActionDecisions,ev);
 m.write(roundPath,{host:'a',phase:'lobby',seats:{0:{uid:'a'}}});
 await m.C.stakes.leave(m.login('a'),true,undefined);
 assert.equal(m.getRound().phase,'aborted');assert.deepEqual(m.read(path).paidActionDecisions,ev);
});

test('ClubCore watches pending online receipt, recovers cancelled marker, then removes listeners',async()=>{
 const m=model(),path='rooms/witch/'+room;
 m.getRound().phase='play';m.getRound().startedBy='host-client';
 m.getRound().hostSession={clientId:'host-client',connection:'connection-1'};
 m.write(path+'/state',{gid:id,over:0,ver:1});
 const c={uid:'a',game:'witch',id:'watch-test',round:id,action:'auto',cost:1,mode:'online',room};
 await m.C.paidActions.reserve(c);await m.C.paidActions.begin(c);
 m.ctx.syncPaidRecovery('a',m.own('a').gemOperations);
 assert.equal(m.listeners.size,2);
 const marker=path+'/paidActionDecisions/a/watch-test';
 m.write(marker,{...m.read(marker),state:'cancelled'});
 m.listeners.get(marker)();
 await new Promise(resolve=>setTimeout(resolve,320));
 assert.equal(m.own('a').gems,100);assert.equal(m.own('a').gemOperations['op_paid-watch-test'].state,'refunded');
 m.ctx.syncPaidRecovery('a',m.own('a').gemOperations);
 assert.equal(m.listeners.size,0);m.ctx.clearPaidRecovery();
});

const clubPath='rooms/witch/'+room;
function adapter(m,u,saved=null) {
  m.login(u);
  return makeWitchClubRoom({core:m.C,readRoom:async path=>copy(m.read(path)),
    currentUid:()=>m.auth.currentUser?.uid,code:room,uid:u,saved});
}
test('New adapter creates common room, validates metadata, never reads historical room',async()=>{
 const m=model();m.write(clubPath,null);
 m.write('rooms/witch_'+room,{phase:'play',roundId:'legacy-evidence'});
 const a=adapter(m,'a');
 assert.equal(a.path,witchClubRoomPath(room));
 await assert.rejects(a.create({k:2,deck:32,lv:1},'A'),/invalid-room-meta/);
 await assert.rejects(a.create({k:6,deck:52,lv:1},'A'),/invalid-room-meta/);
 await a.create({k:2,deck:36,lv:1},'A');
 assert.equal(m.read(clubPath).protocol,'club-stakes-v1');
 assert.equal(m.read('rooms/witch_'+room).roundId,'legacy-evidence');
 assert.equal((await a.inspect()).member,true);
 assert.equal(m.own('a').gems,100);
 await assert.rejects(a.prepare(),/unconfirmed/);
});
test('Witch lobby supports zero draft, one bot, all bots, host confirmation and immutable bet',async()=>{
 const m=model(1,[0,0,0,0,0,0]);m.write(clubPath,null);
 const a=adapter(m,'a');
 await a.create({k:6,deck:36,lv:1},'A');
 await a.bet(0);
 assert.equal((await a.inspect()).bets.a.confirmed,true);
 assert.equal(m.own('a').gemOperations,undefined);
 await a.addBot(false,i=>'Bot '+i);
 assert.equal(Object.keys(m.getRound().seats).length,2);
 const b=adapter(m,'b');await b.join('B');
 m.login('a');await a.addBot(true,i=>'Bot '+i);
 assert.equal(Object.keys(m.getRound().seats).length,6);
 const c=adapter(m,'c');await assert.rejects(c.join('C'),/unconfirmed/);
 m.login('a');const view=await a.prepare();
 assert.equal(view.phase,'ready');assert.equal(view.bets.a.amount,0);
 assert.equal(m.own('a').gems,100);
 m.login('b');await b.bet(25);
 await assert.rejects(b.bet(50),/unconfirmed/);
 assert.equal((await b.bet(25)).bets.b.amount,25);
 assert.equal(m.ctx.stakePhase('witch',m.getRound()),'paying');
 assert.equal(m.own('b').gems,100);
});
test('Adapter reaches playing through actual core drive, then finalizes bot win and returns individual stakes',async()=>{
 const m=model(1,[0,10]);m.write(clubPath,null);const a=adapter(m,'a');
 await a.create({k:6,deck:36,lv:1},'A');await a.bet(5);
 const b=adapter(m,'b');await b.join('B');m.login('a');await a.addBot(true,i=>'Bot '+i);
 await a.prepare();m.login('b');await b.bet(10);
 const flush=()=>new Promise(r=>setTimeout(r,10));
 m.login('a');
 // First drive arms and registers host; next advances the round.
 for(let i=0;i<5;i++){await a.drive();await flush();}
 assert.equal(m.getRound().phase,'paying');
 m.login('b');await b.drive();await flush();
 m.login('a');for(let i=0;i<5;i++){await a.drive();await flush();}
 const r=m.getRound();assert.equal(r.phase,'play');assert.equal(r.startedBy,a.context.clientId);
 assert.equal(m.own('a').gems,95);assert.equal(m.own('b').gems,90);
 const p=await a.publish(r.id,null,{state:{gid:r.id,ver:1,over:1,witch:5,result:{witch:5},fin:[0,1,2,3,4]}});
 assert.equal(p.payoutDone,true);assert.deepEqual(p.shares,{a:5,b:10});
 await a.drive();await flush();m.login('b');await b.drive();await flush();
 assert.equal(m.own('a').gems,100);assert.equal(m.own('b').gems,100);
 assert.equal(m.own('a').witchStats.online.wins,1);
 assert.equal(m.own('b').witchStats.online.wins,1);
 m.login('a');assert.equal((await a.rematch()).phase,'lobby');
});
test('Configured join and fill use actual capacity, guest cannot alter roster or host draft',async()=>{
 const m=model(1,[0,0]);m.write(clubPath,null);const a=adapter(m,'a');
 await a.create({k:2,deck:36,lv:1},'A');
 const b=adapter(m,'b');
 assert.equal((await m.C.stakes.join(b.context,'B',6)).committed,false);
 await b.join('B');
 await assert.rejects(b.bet(0),/unconfirmed/);
 await assert.rejects(b.addBot(true,i=>'B'+i),/unconfirmed/);
 m.login('a');assert.equal((await m.C.stakes.fill(a.context,6,i=>'B'+i)).committed,false);
 assert.equal(Object.keys(m.getRound().seats).length,2);
});
test('Guest leaves lobby without charging; cancels betting without clearing financial round',async()=>{
 const m=model();m.write(clubPath,null);const a=adapter(m,'a');await a.create({k:2,deck:36,lv:1},'A');
 const b=adapter(m,'b');await b.join('B');
 assert.equal((await b.leave()).kept,false);assert.equal(Object.keys(m.getRound().seats).length,1);
 await b.join('B');m.login('a');await a.bet(0);await a.prepare();
 const oldId=m.getRound().id;
 m.login('b');assert.equal((await b.leave()).kept,true);
 assert.equal(m.getRound().phase,'aborted');assert.equal(m.getRound().id,oldId);
 m.login('a');await assert.rejects(a.rematch(),/unconfirmed/);
 await m.settle('a');assert.equal((await a.rematch()).phase,'lobby');
 assert.equal(m.own('a').gems,100);
});
test('Guest return to menu during play retains membership; cancellation waits for refunds',async()=>{
 const m=model();m.getRound().phase='paying';await m.settle('a');await m.settle('b');
 m.getRound().phase='play';const h=m.activeHost();
 const b=adapter(m,'b');assert.equal((await b.leave()).kept,true);
 assert.equal(m.getRound().phase,'play');assert.equal((await b.inspect()).member,true);
 m.login('a');assert.equal((await m.C.stakes.cancelRound(h,id)).committed,true);
 assert.equal((await m.C.stakes.resetLobby(h,id)).committed,false);
 await m.settle('a');await m.settle('b');m.login('a');
 assert.equal((await m.C.stakes.resetLobby(h,id)).committed,true);
 assert.equal(m.own('b').gems,100);
});
test('Only active host, current revision and round can publish; no direct configured finalization',async()=>{
 const m=model();m.getRound().phase='play';const h=m.activeHost();
 const p={state:{gid:id,ver:1,over:0}};
 assert.equal((await m.C.stakes.publish({...h,clientId:'other'},id,null,p)).committed,false);
 assert.equal((await m.C.stakes.publish(h,id,null,p)).committed,true);
 assert.equal((await m.C.stakes.publish(h,id,null,p)).committed,false);
 assert.throws(()=>m.C.stakes.publish(h,id,1,{state:{gid:'wrong',ver:2}}),/invalid-game-revision/);
 assert.throws(()=>m.C.stakes.finish(h,p.state,{}),/configured-room-use-publish/);
 m.getRound().hostDisconnects={active:Date.now()};
 assert.equal((await m.C.stakes.publish(h,id,1,{state:{gid:id,ver:2,over:0}})).committed,false);
});
test('Queue and game update are atomic, lost response cannot replay same card action',async()=>{
 const m=model();m.getRound().phase='play';const h=m.activeHost();
 await m.C.stakes.publish(h,id,null,{state:{gid:id,ver:1,over:0},hands:{b:['h6','d6']}});
 const b=adapter(m,'b');await b.queue(id,1,'draw1',{a:'draw',i:0});
 await b.queue(id,1,'draw1',{a:'draw',i:0});
 await assert.rejects(b.queue(id,1,'draw1',{a:'draw',i:1}),/unconfirmed/);
 await assert.rejects(b.queue(id,1,'draw2',{a:'draw',i:0}),/unconfirmed/);
 await assert.rejects(b.queue(id,1,'paid',{a:'auto',i:0}),/invalid-room-action/);
 m.login('a');m.fault(clubPath);
 const patch={state:{gid:id,ver:2,over:0},hands:{b:['d6']}};
 await assert.rejects(m.C.stakes.publish(h,id,1,patch,{uid:'b',id:'draw1'}),/lost acknowledgement/);
 assert.deepEqual(m.read(clubPath+'/hands/b'),['d6']);
 assert.equal(m.read(clubPath+'/actionAcks/b/draw1').consumedAt,2);
 assert.equal((await m.C.stakes.publish(h,id,1,patch,{uid:'b',id:'draw1'})).committed,false);
 m.login('b');await b.queue(id,1,'draw1',{a:'draw',i:0});
 assert.equal(m.read(clubPath+'/actions/b/draw1'),null);
});
test('Stale queued action is discarded with explicit acknowledgement, not silently replayed',async()=>{
 const m=model();m.getRound().phase='play';const h=m.activeHost();
 await m.C.stakes.publish(h,id,null,{state:{gid:id,ver:1}});
 const b=adapter(m,'b');await b.queue(id,1,'pair1',{a:'pair',i:0,j:1});
 m.login('a');await m.C.stakes.publish(h,id,1,{state:{gid:id,ver:2}});
 assert.equal((await m.C.stakes.publish(h,id,2,{state:{gid:id,ver:3}},{uid:'b',id:'pair1'})).committed,false);
 assert.equal((await m.C.stakes.discardAction(h,id,2,{uid:'b',id:'pair1'})).committed,true);
 assert.equal(m.read(clubPath+'/actionAcks/b/pair1').rejected,true);
});
test('Terminal state and payouts survive lost response together; no cancellation or double payout',async()=>{
 const m=model(1,[0,10]);m.getRound().phase='paying';await m.settle('a');await m.settle('b');
 m.getRound().phase='play';const h=m.activeHost();
 await m.C.stakes.publish(h,id,null,{state:{gid:id,ver:1,over:0}});
 m.fault(clubPath);
 const p={state:{gid:id,ver:2,over:1,witch:1,result:{witch:1},fin:[0]}};
 await assert.rejects(m.C.stakes.publish(h,id,1,p),/lost acknowledgement/);
 assert.equal(m.getRound().phase,'over');assert.equal(m.read(clubPath+'/state').over,1);
 assert.equal((await m.C.stakes.cancelRound(h,id)).committed,false);
 assert.equal((await m.C.stakes.publish(h,id,1,p)).committed,false);
 await m.settle('a');await m.settle('a');await m.settle('b');
 assert.equal(m.own('a').gems,110);assert.equal(m.own('b').gems,90);
});
test('Saved context scoped to UID and code; a legacy room never opens as common room',async()=>{
 const m=model();const a=adapter(m,'a');const saved=a.savedMembership();
 assert.equal(adapter(m,'a',saved).context.clientId,a.context.clientId);
 assert.notEqual(adapter(m,'b',saved).context.clientId,a.context.clientId);
 m.login('a');await a.inspect();
 m.login('b');await assert.rejects(a.inspect(),/account-changed/);
 m.write(clubPath,{host:'a',phase:'play'});
 await assert.rejects(adapter(m,'a').inspect(),/not-a-witch-club-room/);
});
test('Host resume requires same client, room and current checkpoint; projection exposes only own hand',()=>{
 const m=model();m.getRound().phase='play';const a=adapter(m,'a');
 m.getRound().startedBy=a.context.clientId;const saved=a.savedMembership();
 m.write(clubPath+'/state',{gid:id,ver:3});
 m.write(clubPath+'/hands',{a:['s12'],b:['h6']});
 m.write(clubPath+'/voicePrivate',{a:{one:'secret'},b:{one:'other'}});
 const r=m.read(clubPath);
 assert.equal(canResumeWitchHost(r,saved,{ver:3,game:{gid:id}},'a',room),true);
 assert.equal(canResumeWitchHost(r,saved,{ver:2,game:{gid:id}},'a',room),false);
 assert.equal(canResumeWitchHost(r,saved,{ver:3,game:{gid:id}},'b',room),false);
 assert.deepEqual(projectWitchClubRoom(r,'b').hands,['h6']);
 assert.deepEqual(projectWitchClubRoom(r,'b').voicePrivate,{one:'other'});
});
test('Expired host cannot re-register before common cancellation',async()=>{
 const m=model();m.getRound().phase='paying';
 const c=m.login('a');m.getRound().hostSession={clientId:c.clientId,connection:'old'};
 m.getRound().hostDisconnects={old:Date.now()-300100};
 await m.ctx.registerStakeHost(c,copy(m.getRound()));
 assert.equal(m.getRound().hostSession.connection,'old');
 m.C.stakes.drive(c,m.getRound(),true,()=>{});
 await new Promise(r=>setTimeout(r,10));
 assert.equal(m.getRound().phase,'aborted');
});
test('Ordinary move and common paid-action effect cannot overwrite one another at the same revision',async()=>{
 const m=model();m.getRound().phase='play';const h=m.activeHost();
 await m.C.stakes.publish(h,id,null,{state:{gid:id,ver:1,over:0,auto:false}});
 const cmd={uid:'a',game:'witch',id:'same-revision',round:id,action:'auto',cost:1,mode:'online',room};
 await m.C.paidActions.reserve(cmd);await m.C.paidActions.begin(cmd);
 await m.C.stakes.publish(h,id,1,{state:{gid:id,ver:2,over:0,auto:false,turn:1}});
 const actor={uid:'a',clientId:h.clientId,connection:'active'};
 const stale=await m.C.paidActions.executeOnline(cmd,actor,1,view=>({state:{...view.state,ver:2,auto:true}}));
 assert.equal(stale.state,'queued');
 const applied=await m.C.paidActions.executeOnline(cmd,actor,2,view=>({state:{...view.state,ver:3,auto:true}}));
 assert.equal(applied.state,'executed');
 const tx=await m.C.stakes.publish(h,id,2,{state:{gid:id,ver:3,over:0,auto:false,turn:0}});
 assert.equal(tx.committed,false);
 await m.C.paidActions.confirm(cmd);assert.equal(m.own('a').gems,99);
 assert.equal(m.read(clubPath+'/state').auto,true);
 assert.equal(m.read(clubPath+'/state').turn,1);
});

test('Paid final auto-discard closes bank in same room transaction, even after lost acknowledgement',async()=>{
 const m=model(1,[0,10]);m.getRound().phase='paying';await m.settle('a');await m.settle('b');
 m.getRound().phase='play';const h=m.activeHost();
 await m.C.stakes.publish(h,id,null,{state:{gid:id,ver:1,over:0,auto:false}});
 const cmd={uid:'a',game:'witch',id:'paid-final',round:id,action:'auto',cost:1,mode:'online',room};
 await m.C.paidActions.reserve(cmd);await m.C.paidActions.begin(cmd);
 const actor={uid:'a',clientId:h.clientId,connection:'active'};
 const effect=()=>({state:{gid:id,ver:2,auto:true,over:1,witch:1,result:{witch:1},fin:[0]}});
 m.fault(clubPath);
 await assert.rejects(m.C.paidActions.executeOnline(cmd,actor,1,effect),/lost acknowledgement/);
 assert.equal(m.getRound().phase,'over');
 assert.equal(m.getRound().payouts.a,10);
 assert.equal(m.read(clubPath+'/paidActionDecisions/a/paid-final').state,'executed');
 assert.equal((await m.C.paidActions.recover(cmd)).state,'confirmed');
 assert.equal((await m.C.paidActions.refund(cmd)).state,'confirmed');
 await m.settle('a');await m.settle('b');await m.settle('a');
 assert.equal(m.own('a').gems,109);assert.equal(m.own('b').gems,90);
});
test('Paid terminal effect without valid bank allocation cannot commit or falsely confirm',async()=>{
 const m=model();m.getRound().phase='play';const h=m.activeHost();
 await m.C.stakes.publish(h,id,null,{state:{gid:id,ver:1,over:0}});
 const cmd={uid:'a',game:'witch',id:'invalid-final',round:id,action:'auto',cost:1,mode:'online',room};
 await m.C.paidActions.reserve(cmd);await m.C.paidActions.begin(cmd);
 await assert.rejects(m.C.paidActions.executeOnline(cmd,{uid:'a',clientId:h.clientId,connection:'active'},1,
 ()=>({state:{gid:id,ver:2,over:1,witch:1,result:{witch:1},fin:[0]}})),/finalization-unconfirmed/);
 assert.equal(m.getRound().phase,'play');assert.equal(m.read(clubPath+'/state').ver,1);
 assert.equal(m.read(clubPath+'/paidActionDecisions/a/invalid-final').state,'queued');
 assert.equal((await m.C.paidActions.refund(cmd)).state,'refunded');assert.equal(m.own('a').gems,100);
});

test('Host with missing checkpoint suspends only gameplay and allows eventual cancellation and refund',async()=>{
 const m=model(1,[0,10]);m.getRound().phase='paying';
 await m.settle('a');await m.settle('b');m.getRound().phase='play';
 const a=adapter(m,'a'),r=m.getRound();
 r.startedBy=a.context.clientId;r.hostSession={clientId:a.context.clientId,connection:'active'};
 a.context.hostConnection={id:r.id,epoch:1,connection:'active',disconnect:{cancel:async()=>{}}};
 await a.drive(()=>{},m.read(clubPath),false);await new Promise(r=>setTimeout(r,10));
 assert.equal(a.context.closed,undefined);
 assert.equal(a.context.hostSuspended,true);
 assert.ok(m.getRound().hostDisconnects.active>0);
 const t=m.getRound().hostDisconnects.active;
 await a.drive(()=>{},m.read(clubPath),false);await new Promise(r=>setTimeout(r,5));
 assert.equal(m.getRound().hostDisconnects.active,t);
 m.getRound().hostDisconnects.active=Date.now()-300100;
 m.login('b');await adapter(m,'b').drive(()=>{});await new Promise(r=>setTimeout(r,10));
 assert.equal(m.getRound().phase,'aborted');
 await m.settle('b');await m.settle('a');
 assert.equal(m.own('a').gems,100);assert.equal(m.own('b').gems,100);
});

test('Suspended host cannot register new gameplay session until checkpoint is restored',async()=>{
 const m=model();m.getRound().phase='play';const a=adapter(m,'a');
 m.getRound().startedBy=a.context.clientId;
 m.getRound().hostSession={clientId:a.context.clientId,connection:'old'};
 m.getRound().hostDisconnects={old:Date.now()-1000};
 await a.drive(()=>{},m.read(clubPath),false);
 await m.ctx.registerStakeHost(a.context,copy(m.getRound()));
 assert.equal(m.getRound().hostSession.connection,'old');
 await a.drive(()=>{},m.read(clubPath),true);await new Promise(r=>setTimeout(r,10));
 assert.notEqual(m.getRound().hostSession.connection,'old');
 assert.equal(m.getRound().phase,'play');
});

const soloDetails=(id='solo-one', place=1, lv=1, k=6, deck=36)=>({matchId:id,place,lv,k,deck});
const submitWitch=(m,c,extra={})=>m.C.recordGame({uid:'a',game:'witch',id:c.matchId,mode:'bots',
 result:c.place<c.k?'win':'lose',details:c,...extra});
const noRoll=()=>[0.999999,0.999999,0.999999,0.999999];
test('Witch solo uses exact existing reward tiers and rank coefficients, all 30 difficulty/deck/placement combinations',()=>{
 const policy=registry.GAME_REGISTRY.witch.soloPolicy;
 for(const [deck,k] of [[36,2],[36,6],[52,2]])for(const lv of [1,2,3])for(let place=1;place<=k;place++){
  const c=soloDetails('sample',place,lv,k,deck);
  assert.equal(policy.result(c),place===k?'lose':'win');
  const expected=place===k?0:Math.max(...chances(c).map(([g])=>g));
  assert.equal(policy.plan(c,()=>0).base,expected);
  assert.equal(policy.plan(c,()=>0).bonus,place===k?0:10);
  assert.equal(policy.plan(c,()=>0.999999).base,place===k?0:Math.max(0,...chances(c).filter(([,p])=>p===100).map(([g])=>g)));
  assert.equal(coefficient(k,place),place===k?0:[2,1.75,1.5,1.25,1][place-1]);
 }
});
test('Shared series spans War and Durak, Witch award at club fifth win, not local fifth win',async()=>{
 const m=model();m.own('a').magnateSave={level:9};
 for(const [game,id] of [['war','war-one'],['durak','durak-one'],['war','war-two'],['durak','durak-two']])
  await m.C.recordGame({uid:'a',game,id,mode:'bots',result:'win'});
 const r=await submitWitch(m,soloDetails());
 assert.equal(r.applied,true);assert.equal(r.base,3);assert.equal(r.bonus,10);assert.equal(r.streak,5);
 assert.equal(m.own('a').games,5);assert.equal(m.own('a').wins,5);assert.equal(m.own('a').gems,113);
 assert.equal(m.own('a').witchStats.bots.streak,1);assert.equal(m.own('a').witchStats.bots.gems,13);
 assert.equal(m.own('a').magnateSave.level,9);
});
test('Fifth local Witch win does not trigger a club bonus at club streak one',async()=>{
 const m=model();m.own('a').witchStats={bots:{streak:4,best:4,played:4,wins:4}};
 const r=await submitWitch(m,soloDetails());
 assert.equal(r.streak,1);assert.equal(r.bonus,0);assert.equal(m.own('a').witchStats.bots.streak,5);
});
test('Witch solo loss resets common series and local series, no reward',async()=>{
 const m=model();m.own('a').streak=4;m.own('a').witchStats={bots:{streak:2}};
 const r=await submitWitch(m,soloDetails('lose-id',6));
 assert.equal(r.base,0);assert.equal(r.bonus,0);assert.equal(r.streak,0);
 assert.equal(m.own('a').gems,100);assert.equal(m.own('a').losses,1);assert.equal(m.own('a').witchStats.bots.streak,0);
});
test('Lost reward acknowledgement and changed random draw use same common receipt and never double count',async()=>{
 const m=model();const c=soloDetails();m.own('a').streak=4;m.fault(userPath('a'));
 await assert.rejects(submitWitch(m,c),/lost acknowledgement/);
 assert.equal(m.own('a').gems,113);m.random(999999);
 const r=await submitWitch(m,c);
 assert.equal(r.applied,false);assert.equal(r.base,3);assert.equal(r.bonus,10);
 assert.equal(m.own('a').gems,113);assert.equal(m.own('a').games,1);
 const old=m.own('a').witchRewardReceipts[c.matchId];
 assert.equal(old.protocol,'club-v1');assert.equal(old.gems,3);
 // Simulate historical deployed code replaying the exact same result.
 assert.equal(legacySoloReward(copy(m.own('a')),c,[0,0,0,0],[0,0]),undefined);
});
test('Historical reward is imported as evidence without new balance, win, streak or statistics changes',async()=>{
 const m=model();const c=soloDetails('historical',2);
 m.write(userPath('a'),legacySoloReward(m.own('a'),c,noRoll(),noRoll()));
 const before=copy(m.own('a'));
 const r=await submitWitch(m,c);
 assert.equal(r.applied,false);assert.equal(r.legacy,true);
 const after=copy(m.own('a'));delete after.gameResults;
 assert.deepEqual(after,before);
 m.random(0);const retry=await submitWitch(m,c);assert.equal(retry.applied,false);
 assert.equal(retry.base,before.witchRewardReceipts[c.matchId].gems);
});
test('Shared result ID with different rank/difficulty or externally supplied credit is rejected',async()=>{
 const m=model(),c=soloDetails();await submitWitch(m,c);
 await assert.rejects(submitWitch(m,{...c,place:2}),/game-result-conflict/);
 await assert.rejects(submitWitch(m,{...c,lv:2}),/game-result-conflict/);
 await assert.rejects(submitWitch(m,soloDetails('external'),{base:500}),/invalid-game-result/);
 await assert.rejects(submitWitch(m,soloDetails('wrong-result'),{result:'lose'}),/invalid-game-result/);
 await assert.rejects(submitWitch(m,{...c,matchId:'__proto__'}),/invalid-solo-result-details/);
 assert.equal(m.own('a').gems,103);
});
test('Missing or corrupt legacy/common counterpart fails closed without balance changes',async()=>{
 const m=model(),c=soloDetails();await submitWitch(m,c);
 delete m.own('a').witchRewardReceipts[c.matchId];
 await assert.rejects(submitWitch(m,c),/legacy-solo-receipt-conflict/);
 const n=model();n.own('a').witchRewardReceipts={[c.matchId]:{...c,gems:3,bonus:0,streak:1,coefficient:2,protocol:'club-v1'}};
 await assert.rejects(submitWitch(n,c),/legacy-solo-common-receipt-missing/);
 n.own('a').witchRewardReceipts[c.matchId].place=2;
 await assert.rejects(submitWitch(n,c),/legacy-solo-receipt-conflict/);
 assert.equal(n.own('a').gems,100);assert.equal(n.own('a').games,0);
});
test('Offline before reward or changed account cannot award another user; online retry completes',async()=>{
 const m=model(),c=soloDetails();m.ctx.dailyConnected=false;
 await assert.rejects(submitWitch(m,c),/game-result-offline/);
 m.ctx.dailyConnected=true;m.login('b');
 await assert.rejects(submitWitch(m,c),/game-account-changed/);
 m.login('a');await submitWitch(m,c);
 assert.equal(m.own('a').gems,103);assert.equal(m.own('b').gems,100);
});
test('Common reward at balance overflow must leave profile entirely unchanged',async()=>{
 const m=model();m.own('a').gems=Number.MAX_SAFE_INTEGER;
 const before=copy(m.own('a'));
 await assert.rejects(submitWitch(m,soloDetails()),/game-result-not-committed/);
 assert.deepEqual(m.own('a'),before);
});

test('Exhausted historical compatibility ledger fails closed until retention is agreed',async()=>{
 const m=model();m.own('a').witchRewardReceipts=Object.fromEntries(Array.from({length:5000},(_,i)=>['old-'+i,{gems:0}]));
 const before=copy(m.own('a'));
 await assert.rejects(submitWitch(m,soloDetails()),/legacy-solo-receipt-limit/);
 assert.deepEqual(m.own('a'),before);
});
test('Legacy path may win the race before new core; existing receipt takes precedence',async()=>{
 const m=model();const c=soloDetails('legacy-first',1,2,2,52);
 m.own('a').streak=4;
 m.write(userPath('a'),legacySoloReward(m.own('a'),c,[0,0,0,0],[0,0]));
 const p=copy(m.own('a')),r=await submitWitch(m,c);
 assert.equal(r.applied,false);assert.equal(r.legacy,true);
 assert.equal(r.base,10);assert.equal(r.bonus,0);assert.equal(m.own('a').streak,5);
 const after=copy(m.own('a'));delete after.gameResults;assert.deepEqual(after,p);
});

test('Shared Witch paid action refuses an existing historical receipt for same ID',async()=>{
 const m=model();const p=m.own('a');p.witchPurchaseReceipts={'old-tool':{status:'paid'}};
 await assert.rejects(m.C.paidActions.reserve({uid:'a',game:'witch',mode:'solo',round:id,id:'old-tool',action:'auto',room:'',cost:1}),/legacy-paid-action-conflict/);
 assert.equal(m.own('a').gems,100);
});
test('Shared stake cannot debit ID already present in historical receipt map',async()=>{
 const m=model();m.own('a').witchSparkRounds={[room+'_'+id]:{amount:0,status:'paid'}};
 await assert.rejects(m.debit('a',0),/legacy-stake-conflict/);
 assert.equal(m.own('a').gems,100);
});

// Six isolated ClubCore contexts share only a transaction-model database.
// No auth switching is used to simulate the other members in these scenarios.
async function sixClients(lv, amounts, humanCount=6){
 const base=model(lv,Array(6).fill(0));base.write(clubPath,null);
 const users='abcdef'.slice(0,humanCount).split('');
 const clients=Object.fromEntries(users.map(u=>[u,model(lv,amounts,base.data,u)]));
 const apps=Object.fromEntries(users.map(u=>[u,adapter(clients[u],u)]));
 await apps.a.create({k:6,deck:36,lv},'A');await apps.a.bet(amounts[0]);
 for(const u of users.slice(1))await apps[u].join(u.toUpperCase());
 if(humanCount<6)await apps.a.addBot(true,i=>'Bot '+i);
 await apps.a.prepare();
 for(const [i,u] of users.slice(1).entries())await apps[u].bet(amounts[i+1]);
 const drain=()=>new Promise(r=>setTimeout(r,0));
 const drive=async (list=users,cycles=8)=>{
  for(let i=0;i<cycles;i++){await Promise.all(list.map(u=>apps[u].drive(()=>{})));await drain();}
 };
 const balances=()=>users.map(u=>base.own(u).gems);
 return {base,users,clients,apps,drive,balances,drain};
}
test('Stage6: six separate sessions, all confirmed, mixed bank, lost debit and payout replies, rematch',async()=>{
 const s=await sixClients(1,[0,5,10,15,20,50]);
 assert.deepEqual(s.balances(),[100,100,100,100,100,100]);
 s.clients.c.fault(userPath('c'));
 await s.drive();
 const r=s.base.getRound();assert.equal(r.phase,'play');
 assert.deepEqual(s.balances(),[100,95,90,85,80,50]);
 assert.equal(Object.values(r.bets).every(b=>b.paid),true);
 const plan={state:{gid:r.id,ver:1,over:1,witch:5,result:{witch:5},fin:[0,1,2,3,4]}};
 await s.apps.a.publish(r.id,null,plan);
 const expected=s.base.getRound().payouts;
 assert.deepEqual(expected,{a:50,b:20,c:15,d:10,e:5,f:0});
 s.clients.b.fault(userPath('b'));await s.drive();await s.drive();
 assert.deepEqual(s.balances(),[150,115,105,95,85,50]);
 assert.equal(s.balances().reduce((a,b)=>a+b),600);
 for(const u of s.users){
  assert.equal(s.base.own(u).games,1);
  assert.equal(s.base.own(u).gemOperations['op_stake-witch-'+room+'-'+r.id].state,'settled');
 }
 await s.apps.a.rematch();
 await s.apps.a.bet(0);await s.apps.a.prepare();
 assert.notEqual(s.base.getRound().id,r.id);
 assert.equal(s.base.getRound().phase,'betting');
});
test('Stage6: six sessions, host confirmed absent, not before five minutes; loss of refund reply and return',async()=>{
 const s=await sixClients(3,[5,10,15,20,25,30]);
 await s.drive();const r=s.base.getRound(),connection=r.hostSession.connection;
 assert.equal(r.phase,'play');
 let clock=Date.now();
 for(const client of Object.values(s.clients))client.ctx.Date=class extends Date{static now(){return clock;}};
 s.base.getRound().hostDisconnects={[connection]:clock-299999};
 await s.drive(s.users.slice(1),2);assert.equal(s.base.getRound().phase,'play');
 // Model a server timestamp at the five-minute boundary without wall-clock sleep.
 clock+=1;
 s.clients.d.fault(userPath('d'));
 await s.drive(s.users.slice(1));assert.equal(s.base.getRound().phase,'aborted');
 assert.equal(s.base.getRound().abortReason,'hostTimeout');
 assert.equal(s.base.own('a').gems,95); // disconnected host cannot self-credit
 assert.deepEqual(s.balances().slice(1),[100,100,100,100,100]);
 await s.drive(s.users);assert.deepEqual(s.balances(),Array(6).fill(100));
 for(const u of s.users)assert.equal(s.base.own(u).games,0);
 await s.drive(s.users);assert.deepEqual(s.balances(),Array(6).fill(100));
});
test('Stage6: two humans and four bots, hard-level minimum, own-stake refunds when bot is Witch',async()=>{
 const s=await sixClients(2,[10,25],2);await s.drive();
 const r=s.base.getRound();assert.equal(r.phase,'play');
 assert.deepEqual(s.balances(),[90,75]);
 assert.equal(Object.values(r.seats).filter(x=>x.bot).length,4);
 await s.apps.a.publish(r.id,null,{state:{gid:r.id,ver:1,over:1,witch:5,result:{witch:5},fin:[0,2,1,3,4]}});
 await s.drive();assert.deepEqual(s.balances(),[100,100]);
 assert.equal(s.base.getRound().refund,true);
 for(const u of s.users)assert.equal(s.base.own(u).witchStats.online.wins,1);
});

test('PR3 review: common core reauthentication restores solo reserve on home page, without Witch adapter',async()=>{
 const m=model(),api=m.C.paidActions;
 const c={uid:'a',game:'witch',id:'home-recovery',round:'solo-round',action:'shuffle',mode:'solo',room:'',cost:1};
 await api.saveSoloCheckpoint({uid:'a',game:'witch',round:c.round,expectedRevision:null,revision:'r1',state:{hand:[1,2,3]}});
 await api.reserve(c);assert.equal(m.own('a').gems,99);
 m.ctx.clearPaidRecovery();m.login('b');m.login('a'); // fresh authorization lifecycle
 await m.ctx.startPaidRecoverySession('a');
 await new Promise(r=>setTimeout(r,380));
 assert.equal(m.own('a').gems,100);
 assert.equal(m.own('a').gemOperations['op_paid-'+c.id].state,'refunded');
 assert.equal(m.own('b').gems,100);
 m.ctx.syncPaidRecovery('a',m.own('a').gemOperations);m.ctx.clearPaidRecovery();
});
test('PR3 review: startup scan does not refund a new same-session attempt or later other-device attempt',async()=>{
 const m=model(),api=m.C.paidActions;
 const c={uid:'a',game:'witch',id:'active-local',round:'solo-round',action:'shuffle',mode:'solo',room:'',cost:1};
 await api.saveSoloCheckpoint({uid:'a',game:'witch',round:c.round,expectedRevision:null,revision:'r1',state:{hand:[1,2,3]}});
 await api.reserve(c);
 await m.ctx.startPaidRecoverySession('a');
 await new Promise(r=>setTimeout(r,380));
 assert.equal(m.own('a').gems,99);
 assert.equal((await api.executeSolo(c,'r1','r2',s=>({...s,hand:[3,2,1]}))).state,'confirmed');
 const second=model(1,[0,10],m.data,'a'),other={...c,id:'later-other-device'};
 await second.C.paidActions.reserve(other);
 m.ctx.syncPaidRecovery('a',m.own('a').gemOperations);
 await new Promise(r=>setTimeout(r,380));
 assert.equal(m.own('a').gemOperations['op_paid-'+other.id].state,'reserved');
 assert.equal((await second.C.paidActions.executeSolo(other,'r2','r3',s=>({...s,hand:[2,1,3]}))).state,'confirmed');
 assert.equal(m.own('a').gems,98);
 m.ctx.clearPaidRecovery();second.ctx.clearPaidRecovery();
});
