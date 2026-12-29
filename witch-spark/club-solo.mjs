// Witch adapter: all currency operations and checkpoint CAS are ClubCore's.
export const SOLO_PROTOCOL='witch-solo-v1';
const copy=x=>JSON.parse(JSON.stringify(x));
const terminal=new Set(['confirmed','refunded','cancelled','insufficient']);
export function makeWitchSolo({core,uid,currentUid,newId,validate,readIntent,saveIntent,clearIntent}){
 const api=core.paidActions, game='witch';
 const active=()=>{if(!uid||currentUid()!==uid)throw Error('solo-account-changed');};
 const checked=cp=>{
  if(cp===null)return null;
  if(!cp||typeof cp.revision!=='string'||cp.state?.protocol!==SOLO_PROTOCOL||
    cp.round!==cp.state.game?.gid||!validate(cp.state.game)||!Array.isArray(cp.state.notes))
    throw Error('invalid-solo-checkpoint');
  return cp;
 };
 async function inspect(){
  active();const info=await api.inspectSolo({uid,game});active();
  return {...info,checkpoint:checked(info.checkpoint)};
 }
 async function recover(){
  const info=await inspect(),local=readIntent();
  // On reopening a match, refund unconfirmed reservations instead of
  // guessing which move to execute. Confirmed effects are never refunded.
  const commands=new Map(info.pending.map(c=>[c.id,c]));
  if(local){
   if(local.uid!==uid||local.game!==game||local.mode!=='solo')throw Error('invalid-solo-intent');
   commands.set(local.id,local);
  }
  for(const cmd of commands.values()){
   active();const r=await api.refund(cmd);active();
   if(!terminal.has(r.state))throw Error('solo-payment-pending');
   if(local?.id===cmd.id)clearIntent(cmd.id);
  }
  return (await inspect()).checkpoint;
 }
 function stateOf(plan){
  const s=copy({protocol:SOLO_PROTOCOL,game:plan.game,notes:plan.notes||[],isStart:!!plan.isStart});
  if(!validate(s.game))throw Error('invalid-solo-plan');
  return s;
 }
 async function save(cp,plan){
  active();const state=stateOf(plan),revision=newId();
  const r=await api.saveSoloCheckpoint({uid,game,round:state.game.gid,expectedRevision:cp?.revision??null,revision,state});
  active();return {...r,checkpoint:checked(r.checkpoint)};
 }
 async function paid(cp,action,plan){
  active();
  if(!cp||cp.state.game.over||!['auto','shuffle'].includes(action)||readIntent())throw Error('solo-payment-pending');
  const state=stateOf(plan);
  if(state.game.gid!==cp.round)throw Error('invalid-solo-plan');
  const cmd={uid,game,round:cp.round,id:newId(),action,mode:'solo',room:'',cost:core.getPaidActionCost(game,action)};
  if(!Number.isSafeInteger(cmd.cost)||cmd.cost<=0)throw Error('invalid-solo-price');
  // The durable operation ID precedes any possible debit. If the browser
  // or network fails, recover() can cancel the same ID, including missing receipts.
  saveIntent(cmd);
  let r=await api.reserve(cmd);active();
  if(r.state==='reserved'){
   r=await api.executeSolo(cmd,cp.revision,newId(),()=>state);active();
   if(r.state==='reserved'){r=await api.refund(cmd);active();}
  }
  if(!terminal.has(r.state))throw Error('solo-payment-pending');
  clearIntent(cmd.id);
  return {state:r.state,checkpoint:(await inspect()).checkpoint};
 }
 return Object.freeze({uid,inspect,recover,save,paid});
}
