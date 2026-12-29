import {roomChange,changeReceipt,receiptKey,toolRoom,recoverToolRoom,toolProfile,validProfile} from './online-room.mjs?v=020A5';
import {roster} from './legacy-room.mjs?v=019I';
const error=reason=>Object.assign(Error(reason),{code:'functions/failed-precondition'});
const randomId=()=>Array.from(crypto.getRandomValues(new Uint8Array(16)),v=>v.toString(16).padStart(2,'0')).join('');
export function makeOnlineClient({db,ref,get,set,runTransaction,auth,connected,now=Date.now}){
 const user=uid=>ref(db,'users/'+uid),room=code=>ref(db,'rooms/witch_'+code);
 const check=uid=>{if(!connected()||auth.currentUser?.uid!==uid)throw Error('Connection/account changed');};
 async function profile(uid,fn){
  check(uid);const r=user(uid);
  const p=(await get(r)).val();if(!validProfile(p))throw error('profile');
  const tx=await runTransaction(r,v=>{
   if(auth.currentUser?.uid!==uid||!connected())return;
   // SDK can initially provide null or stale data even after an explicit get.
   // A no-op still participates in the server compare-and-retry.
   if(!validProfile(v))return v;
   return fn(v)??v;
  },{applyLocally:false});
  check(uid);const final=tx.snapshot.val();if(!tx.committed||!validProfile(final))throw error('profile');return final;
 }
 async function mutate(c,p,fn=roomChange){
  check(c.uid);const r=room(c.code);
  await get(r);let result;
  const tx=await runTransaction(r,v=>{
   if(auth.currentUser?.uid!==c.uid||!connected())return;
   result=fn(v,c,p);
   // Preserve the exact candidate value on rejection. The server checks its
   // hash and retries on current data; never replace it with an earlier get().
   if(result.reason)return v;
   return result.room;
  },{applyLocally:false});
  check(c.uid);
  if(!tx.committed||result?.reason)throw error(result?.reason||'transaction');
  return {result:result.result,room:tx.snapshot.val()};
 }
 async function listing(code,r){
  // The listing is advisory and join always revalidates room state.
  const v=r?.phase==='lobby'?{host:r.seats?.[0]?.nick||'Player',deck:r.meta.deck,k:r.meta.k,lv:r.meta.lv,taken:Object.values(r.seats||{}).filter(Boolean).length,ts:now()}:null;
  try{await set(ref(db,'lobby/witch/'+code),v);}catch(e){console.warn('Witch lobby index',e);}
 }
 async function sync(c){
  check(c.uid);const r=(await get(room(c.code))).val();
  if(!r?.sparkV1||!roster(r)?.ids.includes(c.uid))throw error('membership');
  if(c.roundId&&r.roundId!==c.roundId)return {result:'stale',room:r};
  if(!(r.phase==='paying'||r.phase==='aborted'||r.phase==='play'&&r.payoutDone))return {result:'waiting',room:r};
  const key=receiptKey(c.code,r.roundId);
  const p=await profile(c.uid,v=>{
   if(c.action==='recoverRound'&&!v.witchSparkRounds?.[key])return;
   return changeReceipt(v,r,c.code,c.uid);
  });
  const rec=p?.witchSparkRounds?.[key];if(!rec||rec.code!==c.code||rec.round!==r.roundId||rec.amount!==r.bets?.[c.uid]?.amount)throw error('receipt');
  const action=r.phase==='paying'?'paid':'ack';
  const out=await mutate({...c,roundId:r.roundId,action,status:rec.status},p);
  if(out.room?.phase==='aborted'&&r.phase==='paying')return sync({...c,roundId:r.roundId});
  if(action==='ack')await profile(c.uid,v=>{
   const x=v.witchSparkRounds?.[key];if(!x||x.acked||x.status!==rec.status)return;
   return {...v,witchSparkRounds:{...v.witchSparkRounds,[key]:{...x,acked:true}}};
  });
  return {...out,receipt:rec};
 }
 async function tool(c){
  if(!['auto','shuf'].includes(c.tool)||!/^\d{13}_[a-f0-9]{32}$/.test(c.id||'')||!/^[a-f0-9]{32}$/.test(c.roundId||''))throw error('tool');
  const r=(await get(room(c.code))).val();
  if(!r?.sparkV1||r.roundId!==c.roundId||!roster(r)?.ids.includes(c.uid))throw error('round');
  let p=await profile(c.uid,v=>toolProfile(v,c,'reserve'));
  const rec=p?.witchSparkTools?.[c.id];
  if(!rec||rec.code!==c.code||rec.round!==c.roundId||rec.tool!==c.tool||rec.gid!==c.gid||rec.status==='refunded')throw error('balance');
  if(rec.status==='used')return {result:'already'};
  let out;
  try{out=await mutate(c,p,toolRoom);}catch(e){throw Error('Tool payment pending; retry same operation');}
  const mode=out.result==='rejected'?'refunded':'used';
  p=await profile(c.uid,v=>toolProfile(v,c,mode));
  if(p?.witchSparkTools?.[c.id]?.status!==mode)throw Error('Tool receipt pending');
  if(mode==='refunded')throw error('tool rejected');
  return out;
 }
 async function recoverTool(c){
  if(!['auto','shuf'].includes(c.tool)||!/^\d{13}_[a-f0-9]{32}$/.test(c.id||'')||!/^[a-f0-9]{32}$/.test(c.roundId||'')||c.gid!==c.roundId)throw error('tool');
  const matches=r=>r&&r.code===c.code&&r.round===c.roundId&&r.gid===c.gid&&r.tool===c.tool;
  const p=await profile(c.uid,v=>v),old=p.witchSparkTools?.[c.id];
  if(!matches(old))throw error('receipt');
  if(['used','refunded'].includes(old.status))return {result:old.status};
  if(old.status!=='paid')throw error('receipt');
  const out=await mutate(c,p,recoverToolRoom);
  const mode=out.result==='rejected'?'refunded':'used';
  const final=await profile(c.uid,v=>toolProfile(v,c,mode));
  if(!matches(final.witchSparkTools?.[c.id])||final.witchSparkTools[c.id].status!==mode)throw error('receipt pending');
  return {result:mode};
 }
 return async data=>{
  const uid=auth.currentUser?.uid,code=String(data?.code||'');if(!uid||!/^\d{6}$/.test(code))throw error('input');check(uid);
  const c={...data,uid,code,now:now(),newRound:randomId()};
  if(c.action==='sync'||c.action==='recoverRound')return sync(c);
  if(c.action==='recoverTool')return recoverTool(c);
  if(c.action==='tool')return tool(c);
  if(!['create','join','inspect','leave','bots','bet','prepare','cancel','start','settle','rematch','message','signal'].includes(c.action))throw error('action');
  const p=(await get(user(uid))).val();check(uid);if(!validProfile(p)&&!['inspect','leave'].includes(c.action))throw error('profile');
  if(c.action==='inspect'){
   const r=(await get(room(code))).val(),out=roomChange(r,c,p);
   if(out.reason)throw error(out.reason);return out;
  }
  const out=await mutate(c,p);
  if(['create','join','leave','bots','prepare','cancel','rematch'].includes(c.action))await listing(code,out.room);
  return out;
 };
}
