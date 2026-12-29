'use strict';
import {randomInt} from './random.mjs';
import catalog from './full-catalog.mjs';
const DAILY_REWARDS=Object.freeze([10,15,20,25,30,40,50,60,75,150]);
const PREMIUM=Object.freeze({
 background:catalog.backgrounds.filter(x=>x.collection==='premium'&&!x.free&&x.price>0).map(x=>({id:x.id,field:'witchThemes'})),
 sound:catalog.sounds.filter(x=>x.collection==='elite'&&!x.free&&x.price>0).map(x=>({id:x.assetId,field:'witchSounds'}))
});
const ELITE_CARD='witch-queen-spades-elite';
function clubDate(now) {
 const p=Object.fromEntries(new Intl.DateTimeFormat('en-CA',{timeZone:'Europe/Kyiv',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(now).map(x=>[x.type,x.value]));
 return `${p.year}-${p.month}-${p.day}`;
}
// Sample once per callable, not once per Firebase transaction retry.
// The shuffled order makes each unowned item equally likely, including when another purchase wins a race.
function drawDaily(random=randomInt){
 const category=random(2)===0?'background':'sound';
 const order=PREMIUM[category].map(x=>x.id);
 for(let i=order.length-1;i>0;i--){const j=random(i+1);[order[i],order[j]]=[order[j],order[i]];}
 return {category,order};
}
function applyDaily(p,today,draw=undefined){
 if(!p || !Number.isSafeInteger(p.gems)||p.gems<0)return;
 const s=p.dailyStreak||{};
 if(s.last && s.last>=today)return;
 const d=new Date(today+'T00:00:00Z');if(!Number.isFinite(d.valueOf()))return;
 d.setUTCDate(d.getUTCDate()-1);
 const day=s.last===d.toISOString().slice(0,10)&&Number.isInteger(s.day)&&s.day>=1&&s.day<=10?s.day%10+1:1;
 const amount=DAILY_REWARDS[day-1],gems=p.gems+amount;if(!Number.isSafeInteger(gems))return;
 const next={...p,gems,dailyStreak:{day,last:today}};
 let extra={kind:'none'};
 if(day===5){
  // No client-provided choice. A full category does not reroll or replace the agreed diamonds.
  const category=draw?.category;
  if(!Object.hasOwn(PREMIUM,category)||!Array.isArray(draw.order))return;
  const pool=PREMIUM[category], item=draw.order.map(id=>pool.find(x=>x.id===id)).find(x=>x&&p[x.field]?.owned?.[x.id]!==true);
  if(item){next[item.field]={...p[item.field],owned:{...p[item.field]?.owned,[item.id]:true}};extra={kind:category,id:item.id,game:'witch'};}
  else if(pool.every(x=>p[x.field]?.owned?.[x.id]===true))extra={kind:'complete',category,game:'witch'};
  else return;
 }
 if(day===7){
  const old=p.clubCollectibles?.[ELITE_CARD]?.count??0;
  if(!Number.isSafeInteger(old)||old<0||old>=Number.MAX_SAFE_INTEGER)return;
  next.clubCollectibles={...p.clubCollectibles,[ELITE_CARD]:{game:'witch',rarity:'elite',count:old+1,last:today}};
  extra={kind:'card',id:ELITE_CARD,game:'witch'};
 }
 next.dailyRewardLast={date:today,day,amount,extra};
 return next;
}
export {DAILY_REWARDS,PREMIUM,ELITE_CARD,clubDate,drawDaily,applyDaily};
