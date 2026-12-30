// Spark preview. Client-authoritative rooms; profile transactions only on own UID.
import {recordClubOutcome} from './club-stats.mjs';
import {transition,roster,amountOK,rankedShares,RANK_WEIGHTS} from './legacy-room.mjs?v=019I';
const clone=x=>JSON.parse(JSON.stringify(x));
const ok=(room,result='ok')=>({room,result});
const fail=reason=>({reason});
export const receiptKey=(code,round)=>code+'_'+round;
export const validProfile=p=>p&&Number.isSafeInteger(p.gems)&&p.gems>=0;
export const isTerminal=s=>['settled','refunded','cancelled'].includes(s);
const validRound=s=>typeof s==='string'&&/^[a-f0-9]{32}$/.test(s);
const allAck=(room,r)=>r.ids.every(id=>room.claimed?.[id]===true);
export function roomChange(room,c,p){
 const {uid,action,code}=c;
 if(!/^\d{6}$/.test(code)||!uid)return fail('input');
 if(action==='create'||action==='join'||action==='inspect'){
  if(room&&!room.sparkV1)return action==='inspect'?ok(null,'missing'):fail('legacyRoom');
  const out=legacy(room,c,p);
  if(action==='create'&&out.room)out.room.sparkV1=true;
  return out;
 }
 if(!room?.sparkV1)return action==='leave'?ok(room??null,'missing'):fail('missing');
 const r=roster(room);
 if(!r||!r.ids.includes(uid))return action==='leave'?ok(room,'missing'):fail('membership');
 const host=uid===room.host,phase=room.phase,round=room.roundId;
 const n=clone(room);
 const bet=id=>room.bets?.[id];
 const ready=id=>bet(id)?.confirmed===true&&amountOK(bet(id).amount,room.meta.lv);
 const same=validRound(round)&&round===c.roundId;
 if(action==='start'){
  if(!host||!same)return fail('host');
  if(['paying','play'].includes(phase))return ok(room,'already');
  if(phase!=='ready'||!r.full||!r.ids.every(ready))return fail('notReady');
  n.phase='paying';n.economy='atomic018b';n.paymentStarted=c.now;n.claimed={};return ok(n);
 }
 if(action==='paid'){
  if(!same||!ready(uid))return fail('round');
  if(phase!=='paying')return ok(room,'already');
  if(c.status==='insufficient'){n.phase='aborted';n.abortReason='balance';return ok(n);}
  if(c.status!=='paid')return fail('receipt');
  n.bets[uid].paid=true;
  if(r.ids.every(id=>n.bets[id]?.paid===true))n.phase='play';
  return ok(n);
 }
 if(action==='ack'){
  if(!same||!(phase==='aborted'||phase==='play'&&room.payoutDone)||!isTerminal(c.status))return fail('phase');
  if(phase==='aborted'&&!['refunded','cancelled'].includes(c.status)||phase==='play'&&c.status!=='settled')return fail('receipt');
  if(room.claimed?.[uid])return ok(room,'already');
  n.claimed||={};n.claimed[uid]=true;return ok(n);
 }
 if(action==='settle'){
  if(!same||phase!=='play')return fail('phase');
  if(room.payoutDone)return ok(room,'already');
  const st=room.state,k=r.seats.length,w=st?.witch,fin=Object.values(st?.fin||{});
  if(st?.over!==1||st.gid!==c.gid||st.gid!==round||!Number.isInteger(w)||w<0||w>=k||fin.length!==k-1||new Set(fin).size!==k-1||fin.some(i=>!Number.isInteger(i)||i<0||i>=k||i===w)||!r.ids.every(id=>ready(id)&&bet(id).paid===true))return fail('unfinished');
  const pot=r.ids.reduce((s,id)=>s+bet(id).amount,0), ranked=fin.map((i,j)=>({uid:r.seats[i]?.uid,weight:k===2?100:RANK_WEIGHTS[j]})).filter(x=>x.uid);
  n.shares=!r.seats[w]?.uid||!ranked.length?Object.fromEntries(r.ids.map(id=>[id,bet(id).amount])):rankedShares(pot,ranked,r.ids);
  n.payoutDone=true;return ok(n);
 }
 if(action==='leave'){
  // No stakes have been debited in ready. A guest leaving cancels
  // preparation, frees their seat and keeps the host's confirmed stake.
  if(phase==='ready'&&!host){
   delete n.seats[r.seats.findIndex(s=>s?.uid===uid)];
   n.phase='lobby';delete n.roundId;n.bets=ready(room.host)?{[room.host]:bet(room.host)}:{};
   return ok(n);
  }
  if(phase==='aborted'&&allAck(room,r)){if(host)return ok(null);delete n.seats[r.seats.findIndex(s=>s?.uid===uid)];return ok(n);}
  if(phase==='paying'){n.phase='aborted';n.abortReason='leave';n.seats[r.seats.findIndex(s=>s?.uid===uid)].connected=false;return ok(n,'kept');}
  if((phase==='aborted'||room.payoutDone)&&!allAck(room,r)){n.seats[r.seats.findIndex(s=>s?.uid===uid)].connected=false;return ok(n,'kept');}
 }
 if(action==='cancel'&&phase==='paying'&&host&&same){n.phase='aborted';n.abortReason='cancel';return ok(n);}
 if(action==='rematch'&&phase==='aborted'){
  if(!host||!allAck(room,r))return fail('pending');
  for(const key of ['roundId','economy','bets','shares','claimed','payoutDone','paymentStarted','abortReason','tools','actions','state','hands','voicePrivate'])delete n[key];
  n.phase='lobby';return ok(n);
 }
 if(action==='rematch'&&!allAck(room,r))return fail('pending');
 if(action==='prepare'&&!validRound(c.newRound))return fail('round');
 if(action==='tool')return fail('useToolProtocol');
 return legacy(room,c,p);
}
function legacy(room,c,p){
 const key='witch_'+c.code;
 const root={rooms:room?{[key]:room}:{},users:{[c.uid]:p||{gems:0}}};
 const out=transition(root,c);
 if(out.reason)return out;
 if(out.result==='missing')return ok(null,'missing');
 return {...ok(out.next?out.next.rooms[key]??null:room,out.result),summary:out.room};
}
export function changeReceipt(p,room,code,uid){
 if(!validProfile(p)||!room?.sparkV1||!validRound(room.roundId))return;
 const b=room.bets?.[uid];if(!b?.confirmed||!amountOK(b.amount,room.meta.lv))return;
 const key=receiptKey(code,room.roundId),old=p.witchSparkRounds?.[key];
 if(old&&(old.amount!==b.amount||old.code!==code||old.round!==room.roundId))return;
 if(old&&(isTerminal(old.status)||!['paid','insufficient'].includes(old.status)))return;
 const n=clone(p);n.witchSparkRounds||={};
 const receipt={code,round:room.roundId,amount:b.amount,status:'cancelled'};
 if(room.phase==='paying'){
  if(old)return;
  receipt.status=p.gems>=b.amount?'paid':'insufficient';
  if(receipt.status==='paid')n.gems-=b.amount;
 }else if(room.phase==='aborted'){
  if(old?.status==='paid'){n.gems+=b.amount;receipt.status='refunded';}
 }else if(room.phase==='play'&&room.payoutDone){
  // Recompute the historical bank using the same rule as the original settlement.
  const proposed=roomChange({...room,payoutDone:false},{uid,action:'settle',code,roundId:room.roundId,gid:room.roundId},p);
  if(proposed.reason||roster(room)?.ids.some(id=>proposed.room.shares?.[id]!==room.shares?.[id]))return;
  const share=room.shares?.[uid];
  if(old?.status!=='paid'||!Number.isSafeInteger(share)||share<0||!b.paid||!Number.isSafeInteger(p.gems+share))return;
  n.gems+=share;receipt.status='settled';receipt.share=share;
  const win=room.seats?.[room.state?.witch]?.uid!==uid;
  recordClubOutcome(n,win?'win':'lose');
  const s={played:0,wins:0,losses:0,streak:0,best:0,gems:0,net:0,...n.witchStats?.online};
  s.played++;s.wins+=Number(win);s.losses+=Number(!win);s.streak=win?s.streak+1:0;s.best=Math.max(s.best,s.streak);s.net+=share-b.amount;n.witchStats={...n.witchStats,online:s};
 }else return;
 if(!Number.isSafeInteger(n.gems))return;
 n.witchSparkRounds[key]=receipt;return n;
}
export function toolRoom(room,c){
 if(!room?.sparkV1||room.roundId!==c.roundId)return fail('round');
 const prev=room.tools?.[c.uid]?.[c.id];
 if(prev)return prev===c.tool&&!room.toolRejected?.[c.uid]?.[c.id]?ok(room,'already'):fail('tool');
 if(room.toolRejected?.[c.uid]?.[c.id]===true)return ok(room,'rejected');
 const out=legacy(room,c,{gems:1});
 if(!out.reason)return out;
 const n=clone(room);n.toolRejected||={};n.toolRejected[c.uid]||={};n.toolRejected[c.uid][c.id]=true;
 return ok(n,'rejected');
}
// Recovery may close a historical intent, but must never queue a new action.
export function recoverToolRoom(room,c){
 if(!room?.sparkV1||room.roundId!==c.roundId||room.state?.gid!==c.gid||!roster(room)?.ids.includes(c.uid))return fail('ambiguous');
 const accepted=room.tools?.[c.uid]?.[c.id],rejected=room.toolRejected?.[c.uid]?.[c.id];
 if(accepted!==undefined)return accepted===c.tool&&rejected===undefined?ok(room,'already'):fail('ambiguous');
 if(rejected!==undefined)return rejected===true?ok(room,'rejected'):fail('ambiguous');
 if(room.phase!=='play'||room.economy!=='atomic018b')return fail('ambiguous');
 const n=clone(room);n.toolRejected||={};n.toolRejected[c.uid]||={};n.toolRejected[c.uid][c.id]=true;
 return ok(n,'rejected');
}
export function toolProfile(p,c,mode){
 if(!validProfile(p)||!['reserve','used','refunded'].includes(mode))return;
 const old=p.witchSparkTools?.[c.id];
 if(old&&(old.code!==c.code||old.round!==c.roundId||old.tool!==c.tool||old.gid!==c.gid))return;
 const n=clone(p);n.witchSparkTools||={};
 if(mode==='reserve'){
  if(old||p.gems<1||Object.hasOwn(p.gemOperations||{},'op_paid-'+c.id))return;
  n.gems--;n.witchSparkTools[c.id]={code:c.code,round:c.roundId,tool:c.tool,gid:c.gid,status:'paid'};
 }else{
  if(old?.status!=='paid'||mode==='refunded'&&!Number.isSafeInteger(p.gems+1))return;
  n.witchSparkTools[c.id].status=mode;
  if(mode==='refunded')n.gems++;
 }
 return n;
}
