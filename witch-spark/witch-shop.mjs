'use strict';
import {catalog,groups,quote} from './witch-shop-catalog.mjs';
import {fullQuote} from './witch-full-shop.mjs';
import full from './full-catalog.mjs';
function ownedIds(p) {
  return [...catalog.filter(x=>x.price>0 && p?.witchSounds?.owned?.[x.id]===true).map(x=>x.id),...['backgrounds','tables'].flatMap(k=>full[k]).filter(x=>!x.free&&p?.witchThemes?.owned?.[x.id]===true).map(x=>x.id)];
}
function shopQuote(p,sku) {
  const owned=ownedIds(p);
  if(typeof sku!=='string') throw Error('Invalid SKU');
  if(sku.startsWith('product:')||sku.startsWith('catalog:')||sku==='absolute')return fullQuote(full,sku,owned);
  if(sku.startsWith('sound:')){
    const item=catalog.find(x=>x.id===sku.slice(6)&&x.price>0);
    if(!item) throw Error('Invalid SKU');
    return owned.includes(item.id)?{price:0,original:0,missing:[]}:{price:item.price,original:item.price,missing:[item.id]};
  }
  const mask=/^bundle:([1-9]|1[0-5])$/.exec(sku);
  const selected=sku==='all'?groups:mask?groups.filter((_,i)=>Number(mask[1])&(1<<i)):groups.filter(g=>sku==='pack:'+g);
  if(!selected.length)throw Error('Invalid SKU');
  return quote(selected,owned);
}
function validProfile(p){return p && Number.isSafeInteger(p.gems)&&p.gems>=0;}
function snapshot(p){return {balance:p.gems,owned:ownedIds(p)};}
function transition(p,sku,cost){
  if(!validProfile(p)||!Number.isSafeInteger(cost)||cost<0)return;
  const q=shopQuote(p,sku);
  if(!q.missing.length||q.price!==cost||p.gems<cost)return;
  const theme=id=>id.startsWith('background-')||id.startsWith('table-');
  return {...p,gems:p.gems-cost,witchSounds:{...p.witchSounds,owned:{...p.witchSounds?.owned,...Object.fromEntries(q.missing.filter(id=>!theme(id)).map(id=>[id,true]))}},witchThemes:{...p.witchThemes,owned:{...p.witchThemes?.owned,...Object.fromEntries(q.missing.filter(theme).map(id=>[id,true]))}}};
}
export {shopQuote,validProfile,snapshot,transition};
