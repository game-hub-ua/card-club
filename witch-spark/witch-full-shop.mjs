// Original 016B catalog; purchases exclude free and previously owned items.
function fullQuote(data,sku,owned=[]){
 const products=[...data.backgrounds,...data.tables,...data.sounds], key=x=>x.id.startsWith('sound-')?x.assetId:x.id;
 if(sku.startsWith('product:')){
  const p=products.find(x=>x.id===sku.slice(8)&&!x.free&&x.price>0);
  if(!p)throw Error('Invalid product');
  return owned.includes(key(p))?{price:0,original:0,missing:[]}:{price:p.price,original:p.price,missing:[key(p)]};
 }
 const cs=data.collections;
 const mask=sku==='absolute'?((1<<cs.length)-1):/^catalog:([1-9][0-9]{0,3})$/.test(sku)?Number(sku.slice(8)):0;
 if(!mask||mask>=(1<<cs.length))throw Error('Invalid bundle');
 const indexes=Object.fromEntries(cs.map((c,i)=>[c.id,i]));
 const discounts=new Map(cs.map((c,i)=>[1<<i,c.discountPercent]));
 for(const b of data.bundles)discounts.set(b.collectionIds.reduce((m,id)=>m|(1<<indexes[id]),0),b.discountPercent);
 const byId=new Map(products.map(p=>[p.id,p]));
 const missing=[],weights=cs.map((c,i)=>mask&(1<<i)?c.productIds.reduce((s,id)=>{
  const p=byId.get(id);if(!p||p.free||owned.includes(key(p)))return s;
  missing.push(key(p));return s+p.price;
 },0):0);
 const memo=new Map([[0,0]]),sums=new Map([[0,0]]);
 function sum(m){if(sums.has(m))return sums.get(m);const bit=m&-m,v=weights[Math.log2(bit)]+sum(m^bit);sums.set(m,v);return v;}
 function best(m){if(memo.has(m))return memo.get(m);let v=Math.round(sum(m)*(100-(discounts.get(m)||0))/100);const bit=m&-m;for(let sub=(m-1)&m;sub;sub=(sub-1)&m){if(sub&bit)v=Math.min(v,best(sub)+best(m^sub));}memo.set(m,v);return v;}
 return {original:sum(mask),price:best(mask),missing:[...new Set(missing)]};
}
export {fullQuote};
