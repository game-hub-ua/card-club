// Only historical receipts are eligible; malformed records are kept for review.
import {witchTransition} from './paid-tools.mjs';
const hex32=s=>typeof s==='string'&&/^[a-f0-9]{32}$/.test(s);
const codeOK=s=>typeof s==='string'&&/^\d{6}$/.test(s);
const obj=v=>v&&typeof v==='object'&&!Array.isArray(v);
export function scanLegacyReceipts(p){
 const pending=[],ambiguous=[];
 for(const [id,r] of Object.entries(p?.witchSparkRounds||{})){
  if(r?.acked===true)continue;
  if(!obj(r)||!codeOK(r.code)||!hex32(r.round)||id!==r.code+'_'+r.round||!Number.isSafeInteger(r.amount)||r.amount<0||r.amount>1000||!['paid','insufficient','settled','refunded','cancelled'].includes(r.status)){ambiguous.push({kind:'round',id});continue;}
  pending.push({kind:'round',id,code:r.code,roundId:r.round,action:'recoverRound'});
 }
 for(const [id,r] of Object.entries(p?.witchSparkTools||{})){
  if(r?.status!=='paid')continue;
  if(!/^\d{13}_[a-f0-9]{32}$/.test(id)||!codeOK(r.code)||!hex32(r.round)||r.gid!==r.round||!['auto','shuf'].includes(r.tool)){ambiguous.push({kind:'tool',id});continue;}
  pending.push({kind:'tool',id,code:r.code,roundId:r.round,gid:r.gid,tool:r.tool,action:'recoverTool'});
 }
 for(const [id,r] of Object.entries(p?.witchPurchaseReceipts||{})){
  if(r?.status!=='paid')continue;
  if(!hex32(id)||r.version!==9||r.cost!==1||!['auto','shuffle'].includes(r.action)||typeof r.matchId!=='string'||!/^[a-zA-Z0-9._-]{1,80}$/.test(r.matchId)){ambiguous.push({kind:'solo',id});continue;}
  pending.push({kind:'solo',id,action:r.action,matchId:r.matchId});
 }
 return {pending,ambiguous};
}
export function refundLegacySolo(p,c){
 const r=p?.witchPurchaseReceipts?.[c.id];
 if(!r||r.status!=='paid')return p;
 return witchTransition(p,c,'refund')??p;
}
export function legacyPaidConflict(p,c){
 if(c.game!=='witch')return false;
 return Object.hasOwn(p.witchPurchaseReceipts||{},c.id)||Object.hasOwn(p.witchSparkTools||{},c.id);
}
export async function recoverLegacyBatch({uid,profile,currentUid,connected,online,refundSolo,cursor=0,limit=12}){
 const {pending,ambiguous}=scanLegacyReceipts(profile),results=[];
 const start=pending.length?cursor%pending.length:0;
 for(let i=0;i<Math.min(limit,pending.length);i++){
  if(currentUid()!==uid||!connected())break;
  const c=pending[(start+i)%pending.length];
  try{
   const out=await (c.kind==='solo'?refundSolo(uid,c):online(c));
   results.push({kind:c.kind,id:c.id,result:out?.result||'checked'});
  }catch(e){results.push({kind:c.kind,id:c.id,result:'pending'});}
 }
 return {results,ambiguous,cursor:pending.length?(start+results.length)%pending.length:0};
}

// Only the scheduler is new. Every financial mutation continues through the
// existing receipt recovery transactions. One bounded batch per interval,
// using a fresh profile; no profile event is necessary to finish the backlog.
export function createLegacyRecoveryLoop({
 currentUid,connected,readProfile,runBatch,delay=12000,
 setTimer=setTimeout,clearTimer=clearTimeout,onError=()=>{},onAmbiguous=()=>{}
}){
 let session=null;
 const current=s=>session===s&&currentUid()===s.uid;
 function reset(){
  if(session?.timer!=null)clearTimer(session.timer);
  session=null;
 }
 function schedule(s,ms){
  if(!current(s)||!connected()||!s.wanted||s.running||s.timer!=null)return;
  s.timer=setTimer(()=>{s.timer=null;return tick(s);},ms);
 }
 async function tick(s){
  if(!current(s)||!connected()||s.running)return;
  s.running=true;s.dirty=false;
  try{
   const profile=await readProfile(s.uid);
   if(!current(s)||!connected())return;
   if(!profile||typeof profile!=='object')throw Error('legacy-profile-unavailable');
   const scan=scanLegacyReceipts(profile);
   if(scan.ambiguous.length)onAmbiguous(scan.ambiguous.length);
   if(!scan.pending.length){s.cursor=0;s.wanted=s.dirty;return;}
   const out=await runBatch({uid:s.uid,profile,cursor:s.cursor,
    isCurrent:()=>current(s)&&connected()});
   if(!current(s))return;
   s.cursor=out.cursor;
   // Even if all operations appeared successful, the next authoritative read
   // confirms this. Failed or ambiguous pending entries remain eligible.
   s.wanted=true;
  }catch(e){if(current(s)){s.wanted=true;onError(e);}}
  finally{
   s.running=false;
   if(current(s)&&s.wanted)schedule(s,delay);
  }
 }
 function wake(uid){
  if(!uid||currentUid()!==uid)return;
  if(session?.uid!==uid){reset();session={uid,cursor:0,timer:null,wanted:false,running:false,dirty:false};}
  session.wanted=true;session.dirty=true;
  schedule(session,0);
 }
 function observe(uid,profile){
  if(currentUid()!==uid||!uid)return;
  if(scanLegacyReceipts(profile).pending.length)wake(uid);
 }
 return Object.freeze({reset,wake,observe});
}
