// Witch cosmetic preferences only. Never change balances or purchase receipts.
import {catalog} from './witch-shop-catalog.mjs';
export const SOUND_EVENTS=Object.freeze(['shuffle','draw-card','discard-pair','turn-start','victory','defeat','gem-reward','chat-message','match-start','player-finished','match-finished','witch-self','witch-other']);
export const DEFAULT_SOUNDS=Object.freeze(['freesound_community-riffle-card-shuffle-104313.mp3','843344','774754','249614','706753','270334','592346','242502','243020','777551','521646','default','default']);
const products=new Map(catalog.flatMap(p=>p.clips.map((clip,i)=>[i===0?p.id:clip.id,{product:p,clip}])));
const percent=(x,d)=>Number.isFinite(x)?Math.max(0,Math.min(100,Math.round(x))):d;
export function eligibleSound(key,id,owned=[]){
 if(!SOUND_EVENTS.includes(key))return false;
 if(id==='default'||id==='mute')return true;
 const p=products.get(id)?.product;
 return !!p&&(p.price===0||owned.includes(p.id))&&(!key.startsWith('witch-')||p.group==='elite');
}
export function normalizeSoundSettings(raw={},owned=[]){
 const read=(key,i)=>Array.isArray(raw?.assign)?raw.assign[i]:raw?.assign?.[key];
 return {version:1,enabled:raw?.enabled!==false,master:percent(raw?.master,75),collection:percent(raw?.collection,65),
  vol:Object.fromEntries(SOUND_EVENTS.map(k=>[k,percent(raw?.vol?.[k],100)])),
  assign:Object.fromEntries(SOUND_EVENTS.map((k,i)=>[k,eligibleSound(k,read(k,i),owned)?read(k,i):DEFAULT_SOUNDS[i]]))};
}
export const ownedSounds=p=>catalog.filter(x=>p?.witchSounds?.owned?.[x.id]===true).map(x=>x.id);
export function profileSoundSettings(p){return normalizeSoundSettings(p?.witchSounds?.settings,ownedSounds(p));}
function sorted(value){
 if(!value||typeof value!=='object')return value;
 return Array.isArray(value)?value.map(sorted):Object.fromEntries(Object.keys(value).sort().map(k=>[k,sorted(value[k])]));
}
export function sameSoundSettings(a,b){return JSON.stringify(sorted(a))===JSON.stringify(sorted(b));}
export function soundDraft(config,owned){return normalizeSoundSettings(config,owned);}
export function withSoundSettings(config,s){return {...config,enabled:s.enabled,master:s.master,collection:s.collection,vol:{...s.vol},assign:SOUND_EVENTS.map(k=>s.assign[k])};}
export function changeSoundSettings(p,requested){
 if(!p||!requested||requested.version!==1)return;
 const canonical=normalizeSoundSettings(requested,ownedSounds(p));
 // A purchase must already belong to this profile. Reject unknown/invalid requests.
 if(!sameSoundSettings(canonical,requested))return;
 return {...p,witchSounds:{...p.witchSounds,settings:canonical}};
}
export function playbackSound(settings,key,owned=[]){
 if(!SOUND_EVENTS.includes(key))return null;
 const s=normalizeSoundSettings(settings,owned);
 const gain=s.master*s.collection*s.vol[key]/1000000;
 if(!s.enabled||s.assign[key]==='mute'||gain===0)return {muted:true,gain:0};
 const id=s.assign[key],clip=products.get(id)?.clip;
 return clip?{id,url:clip.url,gain}:{fallback:true,gain};
}
// Actor may know the card; target may know only whether the Witch left their hand.
export function witchTransferSound(e,viewer){
 if(e?.type!=='draw'||!Number.isInteger(viewer))return null;
 if(e.actor===viewer&&e.card==='s12')return 'witch-self';
 if(e.target===viewer&&(e.card==='s12'||e.witchTaken===true))return 'witch-other';
 return null;
}
export function viewerEvent(e,val,viewer){
 if(!e||!val)return e;
 if(e.actor===viewer&&e.type==='draw'&&typeof val.card==='string')return {...e,card:val.card};
 if(e.actor===viewer&&e.type==='pair'&&val.rank!=null)return {...e,rank:val.rank};
 if(e.target===viewer&&e.type==='draw'&&typeof val.witchTaken==='boolean')return {...e,witchTaken:val.witchTaken};
 return e;
}
