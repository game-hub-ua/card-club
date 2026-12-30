// In-memory model of atomic profile and room transactions.
// Runs the actual shared paid-action protocol, not a copy of the business logic.
// No Firebase/network/production credentials.
import test from 'node:test';
import assert from 'node:assert/strict';
import {createPaidActions} from '../core/paid-actions.mjs';
import {getPaidActionCost} from '../game-registry.mjs';

const copy=x=>x===undefined?undefined:JSON.parse(JSON.stringify(x));
const cmd={uid:'guest',id:'operation-1',game:'witch',round:'round-1',action:'shuffle',mode:'online',room:'123456',cost:1};
const host={uid:'host',clientId:'host-client',connection:'host-connection'};
const key=c=>'op_paid-'+c.id;
const solo={...cmd,mode:'solo',room:''};
function model() {
 const users={guest:{gems:20,gemOperations:{op_previous:4}},host:{gems:22},other:{gems:30}};
 const rooms={123456:{host:'host',stakeRound:{id:cmd.round,phase:'play',host:'host',startedBy:host.clientId,
  hostSession:{clientId:host.clientId,connection:host.connection},seats:{0:{uid:'host'},1:{uid:'guest'}}},
  state:{gid:cmd.round,ver:10,auto:false,over:0},hands:{guest:[1,2,3],host:[4,5]}}};
 let uid='guest', online=true, price=1, fail=null,retry=false, switchAfter=null, pause=null;
 const tx=async(table,k,fn,kind)=>{
  const before=copy(table[k]??null);
  const failing=fail?.kind===kind&&fail.skip--<=0 ? fail : null;
  if(failing?.when==='before'){fail=null;throw Error('connection-lost-before');}
  if(retry){retry=false;fn(null);fn(copy(before));} // exercise cold cache and callback retry
  const next=fn(copy(before));
  if(next===undefined)return {committed:false,snapshot:{val:()=>copy(before)}};
  if(next===null)delete table[k];else table[k]=copy(next);
  const committedValue=copy(table[k]??null);
  if(switchAfter===kind){uid='other';switchAfter=null;}
  if(failing?.when==='after'){fail=null;throw Error('connection-lost-after');}
  if(pause?.kind===kind&&pause.skip--<=0){const p=pause;pause=null;p.signal();await p.wait;}
  return {committed:true,snapshot:{val:()=>copy(committedValue)}};
 };
 const nextGemBalance=(gems,delta)=>Number.isSafeInteger(gems)&&gems>=0&&Number.isSafeInteger(gems+delta)&&gems+delta>=0?gems+delta:undefined;
 const make=()=>createPaidActions({currentUid:()=>uid,connected:()=>online,
  profileTx:(u,fn)=>tx(users,u,fn,'profile'),
  roomTx:(c,fn)=>tx(rooms,c.room,fn,'room'),
  readProfile:async u=>copy(users[u]),nextGemBalance,
  getCost:(game,action)=>getPaidActionCost(game,action)!==undefined?price:undefined,knownGame:game=>game==='witch'&&price!==undefined,knownReceiptGame:game=>game==='witch'});
 const api=make();
 const login=u=>{uid=u;};const room=()=>rooms[cmd.room];
 return {api,make,users,rooms,room,login,offline:()=>{online=false;},online:()=>{online=true;},
  price:n=>{price=n;},fault:(kind,when,skip=0)=>{fail={kind,when,skip};},
  pause:(kind,skip=0)=>{let signal,resume;const reached=new Promise(r=>signal=r),wait=new Promise(r=>resume=r);pause={kind,skip,signal,wait};return {reached,resume};},retry:()=>{retry=true;},switchAfter:kind=>{switchAfter=kind;}};
}
const effect=view=>({state:{...view.state,ver:view.state.ver+1},hands:{...view.hands,guest:[3,2,1]}});
const autoEffect=view=>({state:{...view.state,auto:true,ver:view.state.ver+1}});
const receipt=(m,c=cmd)=>m.users[c.uid].gemOperations?.[key(c)];
const decision=(m,c=cmd)=>m.room()?.paidActionDecisions?.[c.uid]?.[c.id];
async function queue(m,c=cmd){
 m.login(c.uid);await m.api.reserve(c);const r=await m.api.begin(c);assert.equal(r.state,'executing');assert.equal(r.queued,true);
}
test('Registered prices, unknown actions/games, invalid price and input rejected',async()=>{
 const m=model();assert.equal(getPaidActionCost('witch','auto'),1);assert.equal(getPaidActionCost('witch','shuffle'),1);
 assert.equal(getPaidActionCost('war','auto'),undefined);assert.equal(getPaidActionCost('__proto__','x'),undefined);
 for(const input of [{...cmd,game:'war'},{...cmd,action:'foo'},{...cmd,cost:0},{...cmd,cost:1.5},{...cmd,id:'evil/id'},{...cmd,room:'bad'}])
  await assert.rejects(m.api.reserve(input),/invalid-paid-action/);
 await assert.rejects(m.api.reserve({...cmd,cost:9}),/paid-action-price-changed/);
 assert.equal(m.users.guest.gems,20);
});
test('Online reserve debits only once and queues no action before confirmation',async()=>{
 const m=model();const other=m.make();
 const result=await Promise.all([m.api.reserve(cmd),other.reserve(cmd)]);
 assert.deepEqual(result.map(r=>r.state),['reserved','reserved']);assert.equal(m.users.guest.gems,19);
 assert.equal(receipt(m).kind,'paidAction-v1');assert.equal(decision(m).state,'prepared');
 assert.equal(m.users.guest.gemOperations.op_previous,4);
 m.login('host');assert.equal((await m.api.executeOnline(cmd,host,10,effect)).state,'prepared');
 assert.deepEqual(m.room().hands.guest,[1,2,3]);
});
test('Reuse of operation ID with different terms or an existing nonpaid receipt fails closed',async()=>{
 const m=model();await m.api.reserve(cmd);
 for(const other of [{...cmd,action:'auto'},{...cmd,round:'other'},{...cmd,cost:2},{...cmd,mode:'solo',room:''}])
  await assert.rejects(m.api.reserve(other),/paid-action-id-conflict/);
 m.users.guest.gemOperations[key({...cmd,id:'collision'})]=5;
 await assert.rejects(m.api.reserve({...cmd,id:'collision'}),/paid-action-id-conflict/);
 assert.equal(m.users.guest.gems,19);
});
test('Price frozen for in-flight operation; new operations use current price',async()=>{
 const m=model();await m.api.reserve(cmd);m.price(2);
 assert.equal((await m.api.reserve(cmd)).state,'reserved');
 await assert.rejects(m.api.reserve({...cmd,id:'new'}),/paid-action-price-changed/);
 assert.equal((await m.api.reserve({...cmd,id:'new',cost:2})).state,'reserved');
 assert.equal(m.users.guest.gems,17);
 assert.equal((await m.api.refund(cmd)).state,'refunded');assert.equal(m.users.guest.gems,18);
});
test('Queue acknowledgement alone cannot confirm or pay out',async()=>{
 const m=model();await queue(m);
 assert.equal((await m.api.begin(cmd)).queued,true);
 assert.equal((await m.api.confirm(cmd)).state,'executing');
 assert.equal((await m.api.recover(cmd)).state,'executing');assert.equal(m.users.guest.gems,19);
 assert.equal(m.room().state.ver,10);
});
test('Only active host/session and current revision can apply the online effect',async()=>{
 const m=model();await queue(m);m.login('host');
 assert.equal((await m.api.executeOnline(cmd,{...host,connection:'wrong'},10,effect)).state,'queued');
 assert.equal((await m.api.executeOnline(cmd,{...host,clientId:'wrong'},10,effect)).state,'queued');
 assert.equal((await m.api.executeOnline(cmd,host,9,effect)).state,'queued');
 m.room().stakeRound.hostDisconnects={[host.connection]:123};
 assert.equal((await m.api.executeOnline(cmd,host,10,effect)).state,'queued');
 delete m.room().stakeRound.hostDisconnects;
 m.login('other');assert.equal((await m.api.executeOnline(cmd,{...host,uid:'other'},10,effect)).state,'queued');
 m.login('host');assert.equal((await m.api.executeOnline(cmd,host,10,effect)).state,'executed');
 assert.equal(m.room().state.ver,11);assert.deepEqual(m.room().hands.guest,[3,2,1]);
});
test('Online execution is atomic with marker and duplicate callback does not mutate again',async()=>{
 const m=model();await queue(m);m.login('host');m.retry();
 let calls=0;const change=v=>{calls++;return effect(v);};
 await m.api.executeOnline(cmd,host,10,change);const observed=calls;
 assert.equal(decision(m).state,'executed');assert.equal(m.room().state.ver,11);
 await m.api.executeOnline(cmd,host,10,change);assert.equal(calls,observed);
 m.login('guest');assert.equal((await m.api.confirm(cmd)).state,'confirmed');
 assert.equal((await m.api.confirm(cmd)).state,'confirmed');assert.equal((await m.api.refund(cmd)).state,'confirmed');
 assert.equal(m.users.guest.gems,19);assert.equal(m.users.host.gems,22);
});
test('Invalid or no-op effect never marks execution; stale callback can retry',async()=>{
 const m=model();await queue(m);m.login('host');
 await assert.rejects(m.api.executeOnline(cmd,host,10,v=>({state:{...v.state,ver:11}})),/paid-action-no-effect/);
 await assert.rejects(m.api.executeOnline(cmd,host,10,v=>({state:{...v.state,ver:11},gems:100})),/invalid-paid-action-effect/);
 assert.equal((await m.api.executeOnline(cmd,host,10,()=>undefined)).state,'queued');
 assert.equal(m.room().state.ver,10);assert.equal(decision(m).state,'queued');
 assert.equal((await m.api.executeOnline(cmd,host,10,autoEffect)).state,'executed');
});
test('Refund wins race: late host execution does not change gameplay or double-credit',async()=>{
 const m=model();await queue(m);assert.equal((await m.api.refund(cmd)).state,'refunded');
 assert.equal((await m.api.refund(cmd)).state,'refunded');
 m.login('host');assert.equal((await m.api.executeOnline(cmd,host,10,effect)).state,'cancelled');
 assert.equal(m.room().state.ver,10);assert.equal(m.users.guest.gems,20);
});
test('Execution wins race: refund confirms, never credits',async()=>{
 const m=model();await queue(m);m.login('host');await m.api.executeOnline(cmd,host,10,effect);
 m.login('guest');assert.equal((await m.api.refund(cmd)).state,'confirmed');assert.equal(m.users.guest.gems,19);
});
test('Definitive host rejection creates cancelled evidence and refunds',async()=>{
 const m=model();await queue(m);m.login('host');assert.equal((await m.api.executeOnline(cmd,host,10,()=>null)).state,'cancelled');
 m.login('guest');assert.equal((await m.api.recover(cmd)).state,'refunded');assert.equal(m.users.guest.gems,20);
});
test('Cancellation before debit creates tombstone and delayed reserve cannot debit',async()=>{
 const m=model();assert.equal((await m.api.refund(cmd)).state,'cancelled');
 assert.equal((await m.api.reserve(cmd)).state,'cancelled');assert.equal(m.users.guest.gems,20);
 assert.equal((await m.api.begin(cmd)).state,'cancelled');assert.equal(decision(m),undefined);
});
test('Lost response after room preparation: retry finds binding, then debits once',async()=>{
 const m=model();m.fault('room','after');await assert.rejects(m.api.reserve(cmd),/connection-lost-after/);
 assert.equal(receipt(m),undefined);assert.equal(decision(m).state,'prepared');assert.equal(m.users.guest.gems,20);
 assert.equal((await m.api.reserve(cmd)).state,'reserved');assert.equal(m.users.guest.gems,19);
});
test('No debit when interrupted before preparing room',async()=>{
 const m=model();m.fault('room','before');await assert.rejects(m.api.reserve(cmd),/connection-lost-before/);
 assert.equal(receipt(m),undefined);assert.equal(decision(m),undefined);assert.equal(m.users.guest.gems,20);
});
test('Lost debit acknowledgement: exact retry reads reserved receipt (solo)',async()=>{
 const m=model();await save(m);m.fault('profile','after');await assert.rejects(m.api.reserve(solo),/connection-lost-after/);
 assert.equal(receipt(m,solo).state,'reserved');assert.equal(m.users.guest.gems,19);
 assert.equal((await m.api.reserve(solo)).state,'reserved');assert.equal(m.users.guest.gems,19);
});
test('Room acknowledgement lost after queue: repeat begin keeps one action',async()=>{
 const m=model();await m.api.reserve(cmd);m.fault('room','after');await assert.rejects(m.api.begin(cmd),/connection-lost-after/);
 assert.equal(receipt(m).state,'executing');assert.equal(decision(m).state,'queued');
 assert.equal((await m.api.begin(cmd)).queued,true);assert.equal(m.users.guest.gems,19);
});
test('Lost execution acknowledgement then new client recovers from Firebase-model evidence',async()=>{
 const m=model();await queue(m);m.login('host');m.fault('room','after');
 await assert.rejects(m.api.executeOnline(cmd,host,10,effect),/connection-lost-after/);
 assert.equal(decision(m).state,'executed');assert.deepEqual(m.room().hands.guest,[3,2,1]);
 m.login('guest');const fresh=m.make();assert.equal((await fresh.recoverAll('guest'))[0].state,'confirmed');
 assert.equal(m.users.guest.gems,19);assert.equal(m.room().state.ver,11);
});
test('Lost refund decision acknowledgement then recover restores balance once',async()=>{
 const m=model();await queue(m);m.fault('room','after');await assert.rejects(m.api.refund(cmd),/connection-lost-after/);
 assert.equal(decision(m).state,'cancelled');assert.equal(m.users.guest.gems,19);
 assert.equal((await m.api.recover(cmd)).state,'refunded');assert.equal((await m.api.recover(cmd)).state,'refunded');
 assert.equal(m.users.guest.gems,20);
});
test('Lost refund credit acknowledgement returns terminal receipt, no second credit (solo)',async()=>{
 const m=model();await save(m);await m.api.reserve(solo);m.fault('profile','after');await assert.rejects(m.api.refund(solo),/connection-lost-after/);
 assert.equal(m.users.guest.gems,20);assert.equal((await m.api.refund(solo)).state,'refunded');assert.equal(m.users.guest.gems,20);
});
test('Room or proof missing: ambiguous action remains pending and cannot be automatically refunded',async()=>{
 const m=model();await queue(m);delete m.room().paidActionDecisions;
 assert.equal((await m.api.refund(cmd)).state,'executing');assert.equal(m.users.guest.gems,19);
 delete m.rooms[cmd.room];
 assert.equal((await m.api.recover(cmd)).state,'executing');assert.equal((await m.api.refund(cmd)).state,'executing');
 assert.equal(m.users.guest.gems,19);
});
test('Retained prepared/queued marker can be cancelled after host timeout or rematch',async()=>{
 for (const phase of ['aborted','replacement']){
  const m=model();await queue(m);
  if(phase==='replacement')m.room().stakeRound.id='new-round';else m.room().stakeRound.phase='aborted';
  assert.equal((await m.api.recover(cmd)).state,'refunded');assert.equal(m.users.guest.gems,20);
 }
});
test('Insufficient, offline, nonparticipant, account switch never debit a different account',async()=>{
 const m=model();m.users.guest.gems=0;assert.equal((await m.api.reserve(cmd)).state,'insufficient');
 assert.equal((await m.api.begin(cmd)).state,'insufficient');assert.equal(m.users.guest.gems,0);
 m.offline();await assert.rejects(m.api.reserve({...cmd,id:'offline'}),/offline/);m.online();
 m.login('other');await assert.rejects(m.api.reserve(cmd),/account-changed/);
 await assert.rejects(m.api.reserve({...cmd,uid:'other'}),/room-unavailable/);assert.equal(m.users.other.gems,30);
 const n=model();await save(n);n.switchAfter('profile');await assert.rejects(n.api.reserve(solo),/account-changed/);
 assert.equal(n.users.guest.gems,19);assert.equal(n.users.other.gems,30);
});
test('Unknown and old receipts excluded from recovery; no unrelated balance writes',async()=>{
 const m=model();await save(m);await m.api.reserve(solo);m.users.guest.gemOperations.legacy={state:'paid',delta:-1};
 m.users.guest.gemOperations.op_paid_bad={...receipt(m,solo),id:'different-id'};
 const pending=m.api.pending(m.users.guest.gemOperations,'guest');assert.deepEqual(pending.map(p=>p.id),[solo.id]);
 assert.equal((await m.api.recoverAll('guest')).length,1);assert.equal(m.users.guest.gems,19);
 assert.equal(m.users.guest.gemOperations.op_previous,4);
});
const initial={hand:[1,2,3],flags:{},empty:[],last:null,auto:false};
const save=(m,state=initial,opts={})=>m.api.saveSoloCheckpoint({uid:'guest',game:'witch',round:cmd.round,
 expectedRevision:null,revision:'revision-1',state,...opts});
test('Solo checkpoint is CAS-versioned and preserves Firebase-sensitive empty/null fields',async()=>{
 const m=model();assert.equal((await save(m)).saved,true);assert.deepEqual((await save(m)).checkpoint.state,initial);
 assert.equal((await save(m,initial,{expectedRevision:'wrong',revision:'revision-2'})).saved,false);
 await assert.rejects(save(m,{...initial,auto:true}),/paid-checkpoint-conflict/);
 assert.equal((await save(m,{...initial,auto:true},{expectedRevision:'revision-1',revision:'revision-2'})).saved,true);
});
test('Solo effect and confirmed receipt are atomic; restart cannot replay or refund',async()=>{
 const m=model();await save(m);await m.api.reserve(solo);
 m.fault('profile','after');await assert.rejects(m.api.executeSolo(solo,'revision-1','revision-2',s=>({...s,auto:true})),/connection-lost-after/);
 const fresh=m.make();assert.equal((await fresh.recover(solo)).state,'confirmed');
 let calls=0;const out=await fresh.executeSolo(solo,'revision-1','revision-3',s=>{calls++;return {...s,hand:[]};});
 assert.equal(out.state,'confirmed');assert.equal(out.checkpoint.state.auto,true);assert.equal(calls,0);
 assert.equal((await fresh.refund(solo)).state,'confirmed');assert.equal(m.users.guest.gems,19);
});
test('Solo refund before execute and stale checkpoint both block effect',async()=>{
 const m=model();await save(m);await m.api.reserve(solo);
 assert.equal((await m.api.executeSolo(solo,'stale','revision-2',s=>({...s,auto:true}))).state,'reserved');
 assert.equal((await m.api.refund(solo)).state,'refunded');
 const out=await m.api.executeSolo(solo,'revision-1','revision-2',s=>({...s,auto:true}));
 assert.equal(out.state,'refunded');assert.equal(out.checkpoint.state.auto,false);assert.equal(m.users.guest.gems,20);
});
test('Solo state absence is not treated as successful execution; reject invalid checkpoint',async()=>{
 const m=model();await assert.rejects(m.api.reserve(solo),/paid-action-checkpoint-required/);
 assert.equal((await m.api.executeSolo(solo,'revision-1','revision-2',s=>s)).state,'missing');
 await assert.rejects(save(m,{bad:undefined}),/invalid-paid-game-state/);
 await assert.rejects(save(m,{bad:'x'.repeat(70000)}),/paid-game-state-too-large/);
 assert.equal(m.users.guest.gems,20);
});

test('Two tabs: cancel between room preparation and debit; delayed reservation hits tombstone',async()=>{
 const m=model(), gate=m.pause('room');
 const first=m.api.reserve(cmd);await gate.reached;
 assert.equal(decision(m).state,'prepared');assert.equal(receipt(m),undefined);
 assert.equal((await m.make().refund(cmd)).state,'cancelled');gate.resume();
 assert.equal((await first).state,'cancelled');assert.equal(m.users.guest.gems,20);
 assert.equal((await m.api.begin(cmd)).state,'cancelled');
});
test('Online debit confirmation lost after actual profile mutation, same ID recovers without double debit',async()=>{
 const m=model();m.fault('profile','after',1);await assert.rejects(m.api.reserve(cmd),/connection-lost-after/);
 assert.equal(receipt(m).state,'reserved');assert.equal(decision(m).state,'prepared');assert.equal(m.users.guest.gems,19);
 assert.equal((await m.make().reserve(cmd)).state,'reserved');assert.equal(m.users.guest.gems,19);
});
test('Online confirmation lost after profile commit: retry reads confirmed receipt and never refunds',async()=>{
 const m=model();await queue(m);m.login('host');await m.api.executeOnline(cmd,host,10,effect);
 m.login('guest');m.fault('profile','after',1);await assert.rejects(m.api.confirm(cmd),/connection-lost-after/);
 assert.equal(receipt(m).state,'confirmed');assert.equal((await m.make().refund(cmd)).state,'confirmed');
 assert.equal(m.users.guest.gems,19);
});
test('Online refund credit acknowledgement lost after profile commit, no repeated credit',async()=>{
 const m=model();await queue(m);m.fault('profile','after',1);await assert.rejects(m.api.refund(cmd),/connection-lost-after/);
 assert.equal(receipt(m).state,'refunded');assert.equal(m.users.guest.gems,20);
 assert.equal((await m.make().recover(cmd)).state,'refunded');assert.equal(m.users.guest.gems,20);
});
test('Prepared intent retained after round ends: no new debit on retry',async()=>{
 const m=model();m.fault('room','after');await assert.rejects(m.api.reserve(cmd),/connection-lost-after/);
 m.room().stakeRound.phase='over';
 assert.equal((await m.api.reserve(cmd)).state,'cancelled');assert.equal(m.users.guest.gems,20);
});
test('Reserve cannot execute in a missing / non-live room; no receipt or debit',async()=>{
 const m=model();delete m.rooms[cmd.room];
 await assert.rejects(m.api.reserve(cmd),/room-unavailable/);assert.equal(m.users.guest.gems,20);
 assert.equal(receipt(m),undefined);
});

test('Solo definitive rejection atomically refunds without changing checkpoint',async()=>{
 const m=model();await save(m);await m.api.reserve(solo);
 const out=await m.api.executeSolo(solo,'revision-1','revision-2',()=>null);
 assert.equal(out.state,'refunded');assert.deepEqual(out.checkpoint.state,initial);assert.equal(m.users.guest.gems,20);
 assert.equal((await m.api.refund(solo)).state,'refunded');assert.equal(m.users.guest.gems,20);
});

test('Solo reservation remains pending in same round and automatically refunds after checkpoint replacement',async()=>{
 const m=model();await save(m);await m.api.reserve(solo);
 assert.equal((await m.api.recover(solo)).state,'reserved');
 await save(m,initial,{round:'next-round',expectedRevision:'revision-1',revision:'revision-2'});
 assert.equal((await m.api.recover(solo)).state,'refunded');assert.equal(m.users.guest.gems,20);
 assert.equal((await m.api.executeSolo(solo,'revision-1','revision-3',s=>({...s,auto:true}))).state,'refunded');
});

// Integration tests of the Witch solo adapter using the actual shared module.
import {makeWitchSolo,SOLO_PROTOCOL} from '../witch-spark/club-solo.mjs';
function soloAdapter(m,storage=new Map(),prefix='a',uid='guest'){
 let n=0;
 const core={paidActions:m.make(),getPaidActionCost};
 return makeWitchSolo({core,uid,currentUid:()=>uid,newId:()=>prefix+'-'+(++n),
   validate:g=>g&&typeof g.gid==='string'&&Array.isArray(g.hand)&&typeof g.over==='boolean',
   readIntent:()=>storage.get('intent'),saveIntent:v=>storage.set('intent',copy(v)),
   clearIntent:id=>{if(storage.get('intent')?.id===id)storage.delete('intent');}});
}
const gamePlan=(gid='match',hand=[1,2,3],auto=false,over=false)=>({game:{gid,hand,auto,over},notes:[]});
test('Solo adapter saves each ordinary transition by CAS; restart reads server state without local game',async()=>{
 const m=model(),a=soloAdapter(m),b=soloAdapter(m,new Map(),'b');
 assert.equal(await a.recover(),null);
 const first=(await a.save(null,gamePlan())).checkpoint;
 const second=(await a.save(first,gamePlan('match',[1,3]))).checkpoint;
 assert.equal(second.state.protocol,SOLO_PROTOCOL);
 assert.deepEqual((await b.recover()).state.game.hand,[1,3]);
 assert.equal(m.users.guest.gems,20);
 const stale=await b.save(first,gamePlan('match',[2,3]));
 assert.equal(stale.saved,false);assert.deepEqual(stale.checkpoint.state.game.hand,[1,3]);
});
test('Solo adapter paid shuffle and auto use shared receipt; free moves preserve paid effect',async()=>{
 const m=model(),a=soloAdapter(m);let cp=(await a.save(null,gamePlan())).checkpoint;
 let r=await a.paid(cp,'shuffle',gamePlan('match',[3,2,1]));assert.equal(r.state,'confirmed');cp=r.checkpoint;
 r=await a.paid(cp,'auto',gamePlan('match',[3],true));assert.equal(r.state,'confirmed');cp=r.checkpoint;
 const free=await a.save(cp,gamePlan('match',[3,4],true));assert.equal(free.saved,true);
 assert.equal(free.checkpoint.state.game.auto,true);assert.equal(m.users.guest.gems,18);
});
test('Solo adapter lost acknowledgement after reservation recovers same ID by refund',async()=>{
 const m=model(),store=new Map(),a=soloAdapter(m,store),cp=(await a.save(null,gamePlan())).checkpoint;
 m.fault('profile','after');await assert.rejects(a.paid(cp,'shuffle',gamePlan('match',[2,1,3])),/connection-lost/);
 assert.equal(m.users.guest.gems,19);assert.ok(store.get('intent'));
 const b=soloAdapter(m,store,'reopen'),r=await b.recover();
 assert.deepEqual(r.state.game.hand,[1,2,3]);assert.equal(m.users.guest.gems,20);assert.equal(store.size,0);
 await b.recover();assert.equal(m.users.guest.gems,20);
});
test('Solo adapter lost acknowledgement after effect recovers confirmed checkpoint without refund',async()=>{
 const m=model(),store=new Map(),a=soloAdapter(m,store),cp=(await a.save(null,gamePlan())).checkpoint;
 m.fault('profile','after',1);await assert.rejects(a.paid(cp,'auto',gamePlan('match',[3],true,true)),/connection-lost/);
 assert.equal(m.users.guest.gems,19);const r=await soloAdapter(m,store,'reopen').recover();
 assert.equal(r.state.game.over,true);assert.equal(r.state.game.auto,true);assert.equal(m.users.guest.gems,19);assert.equal(store.size,0);
});
test('Solo adapter stale paid revision refunds without affecting newer ordinary move',async()=>{
 const m=model(),a=soloAdapter(m),b=soloAdapter(m,new Map(),'b'),cp=(await a.save(null,gamePlan())).checkpoint;
 await b.save(cp,gamePlan('match',[1,3]));
 const r=await a.paid(cp,'shuffle',gamePlan('match',[3,2,1]));
 assert.equal(r.state,'refunded');assert.deepEqual(r.checkpoint.state.game.hand,[1,3]);assert.equal(m.users.guest.gems,20);
});
test('Other device can recover a reserved operation without local intent and cannot reverse confirmed action',async()=>{
 const m=model(),store=new Map(),a=soloAdapter(m,store),cp=(await a.save(null,gamePlan())).checkpoint;
 m.fault('profile','after');await assert.rejects(a.paid(cp,'shuffle',gamePlan('match',[2,1,3])));
 const b=soloAdapter(m,new Map(),'b');await b.recover();assert.equal(m.users.guest.gems,20);
 await a.recover();assert.equal(m.users.guest.gems,20);assert.equal(store.size,0);
 const r=await b.paid(cp,'auto',gamePlan('match',[3],true));
 assert.equal(r.state,'confirmed');await a.recover();assert.equal(m.users.guest.gems,19);
});
test('Lost normal save acknowledgement reads committed revision without repeating move',async()=>{
 const m=model(),a=soloAdapter(m),cp=(await a.save(null,gamePlan())).checkpoint;
 m.fault('profile','after');await assert.rejects(a.save(cp,gamePlan('match',[2,3])));
 const r=await a.recover();assert.deepEqual(r.state.game.hand,[2,3]);
 assert.notEqual(r.revision,cp.revision);assert.equal(m.users.guest.gems,20);
});
test('Failure writing durable intent prevents any debit',async()=>{
 const m=model(),a=soloAdapter(m),cp=(await a.save(null,gamePlan())).checkpoint;
 const bad=makeWitchSolo({core:{paidActions:m.api,getPaidActionCost},uid:'guest',currentUid:()=> 'guest',
  newId:()=> 'bad',validate:()=>true,readIntent:()=>null,saveIntent:()=>{throw Error('storage-full');},clearIntent:()=>{}});
 await assert.rejects(bad.paid(cp,'auto',gamePlan('match',[3],true)),/storage-full/);assert.equal(m.users.guest.gems,20);
});

import fs from 'node:fs';
import vm from 'node:vm';
const witchHTML=fs.readFileSync(new URL('../games/witch.html',import.meta.url),'utf8');
const witchEngine=witchHTML.split('// @@CORE_BEGIN')[1].split('// @@CORE_END')[0];
const witchPlan=witchHTML.slice(witchHTML.indexOf('function planSolo('),witchHTML.indexOf('function acceptSolo('));
function actualSoloEngine(){
 const ctx=vm.createContext({CC:{getLang:()=> 'en'},m:(...a)=>a.join(' '),captureTransition:null,
  reactDraw(){},reactShuf(){},stopTimer(){},validCheckpoint:g=>g&&g.p.flatMap(x=>x.hand).length+2*g.disc===g.deck,
  step(notes,isStart){ctx.captureTransition.notes=notes;ctx.captureTransition.isStart=!!isStart;}});
 vm.runInContext(witchEngine+'\n'+witchPlan+'\nthis.api={planSolo,adopt:g=>G=JSON.parse(JSON.stringify(g)),game:()=>G,pair:actPair,draw:actDraw,auto:actAuto,shuffle:actShuffle,botPick,findPair};',ctx);
 return ctx.api;
}
test('Actual Witch solo engine + shared checkpoint/payment adapter complete six games without card loss or duplicate debit',async()=>{
 for(const [deck,k,lv] of [[36,2,1],[36,6,2],[52,2,3],[36,2,3],[36,6,1],[52,2,2]]){
  const m=model(),e=actualSoloEngine();
  const storage=new Map();let n=0;
  const a=makeWitchSolo({core:{paidActions:m.api,getPaidActionCost},uid:'guest',currentUid:()=> 'guest',
   newId:()=> 'engine-'+(++n),validate:g=>g?.gid==='fullmatch'&&g.p.flatMap(p=>p.hand).length+2*g.disc===deck,
   readIntent:()=>storage.get('intent'),saveIntent:v=>storage.set('intent',copy(v)),clearIntent:()=>storage.delete('intent')});
  let cp=(await a.save(null,e.planSolo(()=>true,{deck,k,lv,gid:'fullmatch'}))).checkpoint;
  e.adopt(cp.state.game);
  if(!e.game().over&&e.game().p[0].hand.length>1){
   const before=e.game().p[0].hand.map(c=>c.id);
   const plan=e.planSolo(()=>e.shuffle(0));assert.notDeepEqual(plan.game.p[0].hand.map(c=>c.id),before);
   assert.deepEqual(e.game().p[0].hand.map(c=>c.id),before,'plan must not mutate visible hand');
   const r=await a.paid(cp,'shuffle',plan);assert.equal(r.state,'confirmed');cp=r.checkpoint;e.adopt(cp.state.game);
  }
  if(!e.game().over&&!e.game().p[0].out){const r=await a.paid(cp,'auto',e.planSolo(()=>e.auto(0)));assert.equal(r.state,'confirmed');cp=r.checkpoint;e.adopt(cp.state.game);}
  let moves=0;
  while(!e.game().over&&moves++<3000){
   const g=e.game();let plan;
   if(g.stage==='pairs'||g.sub==='disc'){const seat=g.stage==='pairs'?0:g.turn,pair=e.findPair(g.p[seat].hand);assert.ok(pair);plan=e.planSolo(()=>e.pair(seat,...pair));}
   else plan=e.planSolo(()=>e.draw(g.turn,g.turn===0?0:e.botPick()));
   assert.ok(plan);const r=await a.save(cp,plan);assert.equal(r.saved,true);cp=r.checkpoint;e.adopt(cp.state.game);
   const cards=e.game().p.flatMap(p=>p.hand);assert.equal(new Set(cards.map(c=>c.id)).size,cards.length);
  }
  assert.ok(e.game().over);assert.equal((await a.recover()).state.game.over,true);
  const charges=Object.values(m.users.guest.gemOperations).filter(r=>r?.state==='confirmed').length;
  assert.equal(m.users.guest.gems,20-charges);assert.ok(charges<=2);
 }
});

test('PR3 review: login/session recovery refunds an abandoned same-round solo reservation exactly once',async()=>{
 const m=model();await save(m);await m.api.reserve(solo);
 assert.equal(m.users.guest.gems,19);
 assert.equal((await m.api.recover(solo,{recoverSession:true})).state,'reserved'); // live local attempt
 m.api.resetSession();m.login('other');m.login('guest');
 assert.equal((await m.api.recoverAll('guest',{recoverSession:true}))[0].state,'refunded');
 assert.equal(m.users.guest.gems,20);
 assert.equal(receipt(m,solo).evidence.kind,'solo-session-recovered');
 assert.deepEqual((await m.api.inspectSolo({uid:'guest',game:'witch'})).checkpoint.state,initial);
 assert.equal((await m.api.recoverAll('guest',{recoverSession:true})).length,0);
 assert.equal((await m.api.executeSolo(solo,'revision-1','revision-2',s=>({...s,auto:true}))).state,'refunded');
 assert.equal(m.users.guest.gems,20);assert.equal(m.users.other.gems,30);
});
test('PR3 review: ordinary notification from another device does not cancel its active solo reservation',async()=>{
 const m=model();await save(m);await m.api.reserve(solo);
 const observer=m.make();
 assert.equal((await observer.recover(solo)).state,'reserved');
 assert.equal((await m.api.executeSolo(solo,'revision-1','revision-2',s=>({...s,auto:true}))).state,'confirmed');
 assert.equal((await observer.recover(solo,{recoverSession:true})).state,'confirmed');
 assert.equal(m.users.guest.gems,19);
});
test('PR3 review: reauth refund racing confirmed solo effect has one terminal outcome',async()=>{
 for(const executeFirst of [true,false]){
  const m=model();await save(m);await m.api.reserve(solo);
  const fresh=m.make();
  if(executeFirst)await m.api.executeSolo(solo,'revision-1','revision-2',s=>({...s,auto:true}));
  const r=await fresh.recover(solo,{recoverSession:true});
  assert.equal(r.state,executeFirst?'confirmed':'refunded');
  const second=await m.api.executeSolo(solo,'revision-1','revision-2',s=>({...s,auto:true}));
  assert.equal(second.state,r.state);assert.equal(m.users.guest.gems,executeFirst?19:20);
 }
});
test('PR3 review: removed catalog action keeps historic solo receipt and amount, rejects new debit/effect',async()=>{
 const m=model();await save(m);await m.api.reserve(solo);m.price(undefined);
 const fresh=m.make();
 assert.deepEqual(fresh.pending(m.users.guest.gemOperations,'guest').map(x=>x.id),[solo.id]);
 await assert.rejects(fresh.reserve({...solo,id:'new-action'}),/invalid-paid-action/);
 await assert.rejects(fresh.executeSolo(solo,'revision-1','revision-2',s=>({...s,auto:true})),/invalid-paid-action/);
 await assert.rejects(fresh.refund({...solo,cost:9}),/paid-action-id-conflict/);
 await assert.rejects(fresh.refund({...solo,id:'missing'}),/price-changed/);
 assert.equal(m.users.guest.gemOperations[key({...solo,id:'missing'})],undefined);
 assert.equal((await fresh.recoverAll('guest'))[0].state,'refunded');
 assert.equal(m.users.guest.gems,20);
 assert.equal((await fresh.refund(solo)).state,'refunded');assert.equal(m.users.guest.gems,20);
});
test('PR3 review: removed online action cancels durable queued intent, confirms completed evidence and holds missing evidence',async()=>{
 for(const evidence of ['queued','executed','missing']){
  const m=model();await queue(m);
  if(evidence==='executed'){m.login('host');await m.api.executeOnline(cmd,host,10,effect);m.login('guest');}
  if(evidence==='missing')delete m.room().paidActionDecisions;
  m.price(undefined);
  const fresh=m.make();assert.equal(fresh.pending(m.users.guest.gemOperations,'guest').length,1);
  await assert.rejects(fresh.begin(cmd),/invalid-paid-action/);
  const r=(await fresh.recoverAll('guest'))[0];
  assert.equal(r.state,{queued:'refunded',executed:'confirmed',missing:'executing'}[evidence]);
  assert.equal(m.users.guest.gems,evidence==='queued'?20:19);
  await fresh.recover(cmd);assert.equal(m.users.guest.gems,evidence==='queued'?20:19);
 }
});

test('PR3 review: acknowledgement from an old solo session is safely recovered after relogin',async()=>{
 const m=model();await save(m);
 const pause=m.pause('profile');
 const attempt=m.api.reserve(solo);await pause.reached;
 assert.equal(m.users.guest.gems,19);
 m.api.resetSession();m.login('other');m.login('guest');
 // The old transaction already committed; its delayed response cannot start a new effect.
 pause.resume();await assert.rejects(attempt,/session-changed/);
 // Even an ordinary late profile notification recognizes a local abandoned ID.
 assert.equal((await m.api.recover(solo)).state,'refunded');
 assert.equal(m.users.guest.gems,20);
 assert.equal((await m.api.recover(solo)).state,'refunded');
});
