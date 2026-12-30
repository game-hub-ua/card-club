// Opt-in real Firebase Emulator acceptance test, NOT part of node --test.
// Creates six disposable test accounts and two new rooms only in demo-game-club.
// Requires the full source site, localhost:8080, Auth:9099, RTDB:9000 and Chromium.
// WITCH_EMULATOR_TEST=1 node tests/browser/witch-emulator-smoke.mjs
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {pathToFileURL} from 'node:url';
import {preflight} from './emulator-preflight.mjs';
if(process.env.WITCH_EMULATOR_TEST!=='1')throw Error('Refusing to run without WITCH_EMULATOR_TEST=1');
const readiness=await preflight();
if(!readiness.ready)throw Error('Emulator preflight refused: '+JSON.stringify(readiness));
console.log('Approved local rules fingerprint: '+readiness.config.sha256);
const {chromium}=await import(process.env.PLAYWRIGHT_MODULE?pathToFileURL(process.env.PLAYWRIGHT_MODULE).href:'playwright');
const site='http://127.0.0.1:8080',url=site+'/games/witch.html?club020a=1';
const allowed=new Set([site,'http://127.0.0.1:9099','http://127.0.0.1:9000']);
const sdk='https://www.gstatic.com/firebasejs/10.12.2/';
const run=randomUUID().slice(0,12),password='Test-'+randomUUID();
const browser=await chromium.launch({headless:true,...(process.env.CHROMIUM_PATH?{executablePath:process.env.CHROMIUM_PATH}:{})});
const contexts=[];
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
async function until(fn,label,timeout=30000){
 const start=Date.now();let error;
 while(Date.now()-start<timeout){try{const result=await fn();if(result)return result;}catch(e){error=e;}await sleep(250);}
 throw Error('Timed out: '+label+(error?' ('+error.message+')':''));
}
async function client(i,existing=false){
 const ctx=await browser.newContext();contexts.push(ctx);
 await ctx.route('**/*',r=>{
  const u=new URL(r.request().url());
  return allowed.has(u.origin)||u.href.startsWith(sdk)?r.continue():r.abort();
 });
 // RTDB can use WebSockets, so HTTP interception alone is insufficient.
 if(typeof ctx.routeWebSocket!=='function')throw Error('Playwright WebSocket routing required');
 await ctx.routeWebSocket('**/*',ws=>{
  const u=new URL(ws.url());
  if(u.protocol==='ws:'&&u.hostname==='127.0.0.1'&&u.port==='9000')ws.connectToServer();else ws.close();
 });
 const p=await ctx.newPage();await p.goto(url);
 await p.waitForFunction(()=>!!window.ClubCore?.auth);
 await p.evaluate(async ({i,run,password,existing,sdk})=>{
  const C=window.ClubCore;
  if(location.origin!=='http://127.0.0.1:8080'||C.auth.app.options.projectId!=='demo-game-club'||
      !String(C.auth.app.options.databaseURL).startsWith('http://127.0.0.1:9000')||!C.witchClubPreviewEnabled)
    throw Error('Not the isolated emulator preview');
  const authSDK=await import(sdk+'firebase-auth.js'),email='witch-'+run+'-'+i+'@example.invalid';
  if(existing)await authSDK.signInWithEmailAndPassword(C.auth,email,password);
  else await authSDK.createUserWithEmailAndPassword(C.auth,email,password);
 },{i,run,password,existing,sdk});
 await p.waitForFunction(()=>window.ClubCore.profile&&window.ClubCore.user?.uid===window.ClubCore.auth.currentUser?.uid);
 if(!existing){
  await p.evaluate(async i=>{
   const C=window.ClubCore,R=C.rtdb;
   const tx=await R.runTransaction(R.ref(R.db,'users/'+C.auth.currentUser.uid),v=>v?{...v,gems:100,nickname:'Test '+i}:v,{applyLocally:false});
   if(!tx.committed)throw Error('fixture profile not committed');
  },i);
  await p.waitForFunction(()=>window.ClubCore.profile?.gems===100);
 }
 return {p,ctx,i,uid:await p.evaluate(()=>window.ClubCore.auth.currentUser.uid)};
}
async function read(client,code){
 return client.p.evaluate(async code=>{const R=window.ClubCore.rtdb;return (await R.get(R.ref(R.db,'rooms/witch/'+code))).val();},code);
}
async function bind(client,code,create=false,lv=1){
 await client.p.evaluate(async ({code,create,lv})=>{
  const C=window.ClubCore,R=C.rtdb,{makeWitchClubRoom}=await import('/witch-spark/club-room.mjs');
  const a=makeWitchClubRoom({core:C,code,uid:C.auth.currentUser.uid,currentUid:()=>C.auth.currentUser?.uid,readRoom:async p=>(await R.get(R.ref(R.db,p))).val()});
  window.testAdapter=a;
  if(create)await a.create({k:6,deck:36,lv},C.profile.nickname);else await a.join(C.profile.nickname);
 },{code,create,lv});
}
const call=(c,method,...args)=>c.p.evaluate(({method,args})=>window.testAdapter[method](...args),{method,args});
const balances=cs=>Promise.all(cs.map(c=>c.p.evaluate(()=>window.ClubCore.profile.gems)));
async function drive(cs,code,phase){
 await until(async()=>{
  await Promise.all(cs.map(c=>c.p.evaluate(()=>window.testAdapter.drive(()=>{}))));
  return (await read(cs[0],code))?.stakeRound.phase===phase;
 },'phase '+phase);
}
async function roomCode(c){
 for(let i=0;i<20;i++){const code=String(100000+Math.floor(Math.random()*900000));if(!(await read(c,code)))return code;}
 throw Error('No unused code');
}
try{
 let cs=await Promise.all(Array.from({length:6},(_,i)=>client(i)));
 const code=await roomCode(cs[0]);
 await bind(cs[0],code,true);
 for(const c of cs.slice(1))await bind(c,code);
 const bets=[0,5,10,15,20,50];await call(cs[0],'bet',bets[0]);await call(cs[0],'prepare');
 await Promise.all(cs.slice(1).map((c,i)=>call(c,'bet',bets[i+1])));
 await drive(cs,code,'play');
 await until(async()=>JSON.stringify(await balances(cs))===JSON.stringify([100,95,90,85,80,50]),'debits');
 const round=(await read(cs[0],code)).stakeRound;
 await call(cs[0],'publish',round.id,null,{state:{gid:round.id,ver:1,over:1,witch:5,result:{witch:5},fin:[0,1,2,3,4]}});
 await drive(cs,code,'over');
 await until(async()=>{
  await Promise.all(cs.map(c=>c.p.evaluate(()=>window.testAdapter.drive(()=>{}))));
  const r=(await read(cs[0],code)).stakeRound;
  return Object.values(r.bets).every(b=>b.settled)&&JSON.stringify(await balances(cs))===JSON.stringify([150,115,105,95,85,50]);
 },'all six payouts');
 assert.equal((await balances(cs)).reduce((a,b)=>a+b),600);
 const receipts=await Promise.all(cs.map(c=>c.p.evaluate(({code,id})=>{
   const p=window.ClubCore.profile;
   return {games:p.games,stats:p.witchStats?.online,receipt:p.gemOperations?.['op_stake-witch-'+code+'-'+id]};
 },{code,id:round.id})));
 for(const [i,r] of receipts.entries()){assert.equal(r.games,1);assert.equal(r.stats.played,1);assert.equal(r.receipt.state,'settled');assert.equal(r.stats.wins,i===5?0:1);}
 await Promise.all(cs.map(c=>c.p.evaluate(()=>window.testAdapter.drive(()=>{}))));
 assert.deepEqual(await balances(cs),[150,115,105,95,85,50]);
 console.log('PASS real emulator: six accounts, zero and positive stakes, bank conserved');
 // Exercise actual reauthentication on the CLUB HOME PAGE, not the Witch UI.
 // The reserved but unexecuted solo action must be resolved from RTDB alone.
 const solo=cs[0], beforeSolo=await solo.p.evaluate(()=>window.ClubCore.profile.gems);
 const cmd={uid:solo.uid,game:'witch',mode:'solo',round:'solo-'+run,id:'recovery-'+run,action:'auto',room:'',cost:1};
 await solo.p.evaluate(async cmd=>{
  const C=window.ClubCore;
  const saved=await C.paidActions.saveSoloCheckpoint({uid:cmd.uid,game:cmd.game,round:cmd.round,expectedRevision:null,revision:'initial',state:{auto:false}});
  if(!saved.saved)throw Error('solo checkpoint not saved');
  if((await C.paidActions.reserve(cmd)).state!=='reserved')throw Error('solo reserve not committed');
 },cmd);
 await until(()=>solo.p.evaluate(({cmd,beforeSolo})=>window.ClubCore.profile?.gems===beforeSolo-1&&window.ClubCore.profile?.gemOperations?.['op_paid-'+cmd.id]?.state==='reserved',{cmd,beforeSolo}),'solo reservation');
 await solo.p.evaluate(()=>window.ClubCore.logout());
 await solo.p.waitForFunction(()=>window.ClubCore.auth.currentUser===null);
 await solo.p.goto(site+'/index.html?club020a=1');
 await solo.p.waitForFunction(()=>!!window.ClubCore?.auth);
 await solo.p.evaluate(async ({sdk,run,password})=>{
  const C=window.ClubCore;
  if(location.origin!=='http://127.0.0.1:8080'||C.auth.app.options.projectId!=='demo-game-club'||
     !String(C.auth.app.options.databaseURL).startsWith('http://127.0.0.1:9000')||!C.witchClubPreviewEnabled)
    throw Error('Not the isolated emulator preview');
  const A=await import(sdk+'firebase-auth.js');
  await A.signInWithEmailAndPassword(C.auth,'witch-'+run+'-0@example.invalid',password);
 },{sdk,run,password});
 await until(()=>solo.p.evaluate(({cmd,beforeSolo})=>window.ClubCore.auth.currentUser?.uid===cmd.uid&&
  window.ClubCore.profile?.gems===beforeSolo&&window.ClubCore.profile?.gemOperations?.['op_paid-'+cmd.id]?.state==='refunded'&&
  location.pathname==='/index.html',{cmd,beforeSolo}),'home-page login refund');
 const afterSolo=await solo.p.evaluate(async cmd=>{
  const C=window.ClubCore,R=C.rtdb;
  await C.paidActions.recover(cmd,{recoverSession:true});
  const p=(await R.get(R.ref(R.db,'users/'+cmd.uid))).val();
  return {gems:p.gems,receipt:p.gemOperations['op_paid-'+cmd.id],checkpoint:JSON.parse(p.paidActionCheckpoints.witch.stateJson)};
 },cmd);
 assert.equal(afterSolo.gems,beforeSolo);assert.equal(afterSolo.receipt.state,'refunded');assert.equal(afterSolo.checkpoint.auto,false);
 console.log('PASS real emulator: solo recovery after explicit reauthentication on club home page; no duplicate refund');
 if(process.env.WITCH_EMULATOR_HOST_TIMEOUT==='1'){
  const before=await balances(cs),code2=await roomCode(cs[0]);
  await bind(cs[0],code2,true,3);for(const c of cs.slice(1))await bind(c,code2);
  await call(cs[0],'bet',5);await call(cs[0],'prepare');
  await Promise.all(cs.slice(1).map(c=>call(c,'bet',5)));await drive(cs,code2,'play');
  const session=(await read(cs[1],code2)).stakeRound.hostSession.connection;
  await cs[0].ctx.close(); // genuine server onDisconnect, no fabricated timestamp
  const absent=await until(async()=> (await read(cs[1],code2))?.stakeRound.hostDisconnects?.[session],'server disconnect');
  await sleep(1000);
  assert.equal((await read(cs[1],code2)).stakeRound.phase,'play');
  await until(async()=>{
   const r=(await read(cs[1],code2)).stakeRound;
   if(r.phase==='aborted'){assert.equal(r.abortReason,'hostTimeout');return true;}
   await Promise.all(cs.slice(1).map(c=>c.p.evaluate(()=>window.testAdapter.drive(()=>{}))));return false;
  },'five-minute timeout',330000);
  // Timestamp originates in emulator; allow wall-clock offset, test pre-boundary
  // in separate model test as well.
  assert.ok(Number.isSafeInteger(absent));
  const stats=await Promise.all(cs.slice(1).map(c=>c.p.evaluate(()=>window.ClubCore.profile.games)));
  assert.deepEqual(stats,[1,1,1,1,1]);
  await until(async()=>JSON.stringify(await balances(cs.slice(1)))===JSON.stringify(before.slice(1)),'guest refunds');
  cs[0]=await client(0,true);
  await until(async()=>JSON.stringify(await balances(cs))===JSON.stringify(before),'host refund after reconnection');
  console.log('PASS real emulator: host offline timeout, all six balances restored');
 }else console.log('SKIP real 5-minute wait: set WITCH_EMULATOR_HOST_TIMEOUT=1 to enable');
}finally{await browser.close();}
