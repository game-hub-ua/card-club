// One durable local queue per authenticated account. No changes to reward odds.
import {valid,chances} from './witch-reward.mjs';
const fields=['matchId','lv','k','deck','place'];
const same=(a,b)=>fields.every(k=>a?.[k]===b?.[k]);
export function soloResult(g,me=0){
 if(!g?.over||!Array.isArray(g.fin)||!Number.isInteger(g.witch)||g.witch<0||g.witch>=g.n||g.fin.length!==g.n-1||new Set(g.fin).size!==g.n-1||g.fin.some(i=>!Number.isInteger(i)||i<0||i>=g.n||i===g.witch))return null;
 const c={matchId:g.gid,lv:g.lv,k:g.n,deck:g.deck,place:me===g.witch?g.n:g.fin.indexOf(me)+1};
 return valid(c)?c:null;
}
export function anyRewardChance(c){
 if(!valid(c))return 0;
 return 100*(1-chances(c).reduce((n,[,p])=>n*(1-p/100),1));
}
export function makeSoloQueue(storage,uid){
 const key='witch019h.pending.'+uid;
 const read=()=>{const raw=storage.getItem(key);if(raw===null)return {};const q=JSON.parse(raw);if(!q||typeof q!=='object'||Array.isArray(q))throw Error('Invalid pending queue');return q;};
 const write=q=>{storage.setItem(key,JSON.stringify(q));};
 return {
  list:()=>Object.values(read()).filter(valid),
  add(c){
   if(!valid(c))return false;
   const q=read(),old=q[c.matchId];
   if(old&&!same(old,c))return false;
   if(!old){write({...q,[c.matchId]:c});}
   return same(read()[c.matchId],c);
  },
  remove(c){const q=read();if(same(q[c.matchId],c)){delete q[c.matchId];write(q);}}
 };
}
