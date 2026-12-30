import * as shop from './witch-shop.mjs';
import * as reward from './witch-reward.mjs?v=019G';
import {witchBound,witchTransition} from './paid-tools.mjs?v=020A5';
import {profileSoundSettings,changeSoundSettings,sameSoundSettings} from './sound-settings.mjs';
import {randomInt} from './random.mjs';
const same=(r,c)=>['lv','k','deck','place','matchId'].every(k=>r?.[k]===c[k]);
export function planAction(name,c={}){
 const soundSnapshot=p=>({...shop.snapshot(p),soundSettings:profileSoundSettings(p)});
 if(name==='witchSoundShop')return {read:true,finish:soundSnapshot};
 if(name==='witchSoundSettingsSave')return {
  change:p=>changeSoundSettings(p,c.settings),
  finish:p=>{if(!changeSoundSettings(p,c.settings)||!sameSoundSettings(p?.witchSounds?.settings,c.settings))throw Error('Sound settings not confirmed');return soundSnapshot(p);}
 };
 if(name==='witchSoundBuy'){
  if(typeof c.sku!=='string'||c.sku.length>100||!Number.isSafeInteger(c.cost)||c.cost<0)throw Error('Invalid purchase');
  return {change:p=>shop.transition(p,c.sku,c.cost),finish:(p,committed)=>{const q=shop.shopQuote(p,c.sku);return {...soundSnapshot(p),result:committed?'bought':!q.missing.length?'owned':q.price!==c.cost?'changed':'insufficient'};}};
 }
 if(name==='witchBotReward'){
  if(!reward.valid(c))throw Error('Invalid match');
  const random=()=>randomInt(1000000)/1000000,values=Array.from({length:4},random),bonus=Array.from({length:2},random);
  return {change:p=>reward.transition(p,c,values,bonus),finish:p=>{const r=p.witchRewardReceipts?.[c.matchId];if(!same(r,c))throw Error('Reward not confirmed');return {receipt:r,stats:p.witchStats?.bots,balance:p.gems};}};
 }
 const op={witchPurchase:'reserve',witchUse:'use',witchRefund:'refund'}[name];
 if(!op||!c||typeof c.id!=='string'||!/^[a-f0-9]{32}$/.test(c.id)||!['auto','shuffle'].includes(c.action)||typeof c.matchId!=='string'||!/^[a-zA-Z0-9._-]{1,80}$/.test(c.matchId))throw Error('Invalid action');
 return {change:p=>witchTransition(p,c,op),finish:p=>{
  const r=p.witchPurchaseReceipts?.[c.id];
  if(!witchBound(r,c)||!(op==='reserve'?['paid','used'].includes(r.status):r.status===(op==='use'?'used':'refunded')))throw Error('Receipt not confirmed');
  return {ok:true,id:c.id,action:c.action,matchId:c.matchId,status:r.status,cost:r.cost,balance:p.gems};
 }};
}
